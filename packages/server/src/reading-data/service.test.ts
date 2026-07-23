import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  parseReadingDataDocument,
  serializeReadingDataDocument,
  type Entry,
  type Feed,
  type ReadingDataDocument,
} from '@agent-collab/contracts';
import { describe, expect, test } from 'bun:test';

import { createDatabase } from '../db/client';
import { createFeedRepository } from '../db/feed-repository';
import { createReadingDataRepository } from '../db/reading-data-repository';
import { createReadingRepository } from '../db/reading-repository';
import { normalizeFeedUrl } from '../feed/fetcher';
import { createReadingDataService } from './service';

function feed(id: string, url: string, folderId: string | null = null): Feed {
  return {
    id,
    url,
    siteUrl: null,
    title: id,
    description: null,
    format: 'rss',
    folderId,
    lastCheckedAtMs: 1,
    lastSuccessfulAtMs: 1,
    lastHttpStatus: 200,
    consecutiveFailureCount: 0,
    lastError: null,
    entryCount: 0,
    createdAtMs: 1,
  };
}

function entry(id: string, feedId: string, sourceKey: string): Entry {
  return {
    id,
    feedId,
    sourceKey,
    url: null,
    title: id,
    author: null,
    summary: null,
    contentHtml: null,
    contentText: id,
    publishedAtMs: null,
    updatedAtMs: null,
    createdAtMs: 1,
  };
}

function snapshot(connection: ReturnType<typeof createDatabase>['connection']): string {
  return JSON.stringify({
    states: connection.query('SELECT * FROM entry_reading_states ORDER BY entry_id').all(),
    entryPositions: connection.query('SELECT * FROM entry_reading_positions ORDER BY entry_id').all(),
    scopePositions: connection.query('SELECT * FROM reading_scope_positions ORDER BY scope_key').all(),
  });
}

function serviceFor(connection: ReturnType<typeof createDatabase>['connection'], nowMs = 900) {
  return createReadingDataService({
    repository: createReadingDataRepository(connection, { normalizeFeedUrl }),
    normalizeFeedUrl,
    now: () => nowMs,
  });
}

describe('reading data export, preview and restore', () => {
  test('exports archived entries after explicit unread and save-for-later commands', () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-reading-data-archive-'));
    const database = createDatabase({ path: join(directory, 'reader.sqlite') });
    try {
      database.initialize();
      const url = normalizeFeedUrl('https://example.com/feed');
      createFeedRepository(database.connection).createFeed(feed('feed-1', url), [entry('entry-1', 'feed-1', 'one')], {
        validators: { etag: null, lastModified: null },
      });
      const readingRepository = createReadingRepository(database.connection);

      readingRepository.setReadState('entry-1', 'archive', 100);
      readingRepository.setReadState('entry-1', 'mark-unread', 101);
      readingRepository.setReadState('entry-1', 'save-for-later', 102);

      const exported = serviceFor(database.connection, 200).export();
      expect(parseReadingDataDocument(exported.document).entries[0]?.state).toEqual({
        isRead: false,
        readAtMs: null,
        isStarred: false,
        starredAtMs: null,
        isSavedForLater: true,
        savedForLaterAtMs: 102,
        isArchived: true,
        archivedAtMs: 100,
      });
    } finally {
      try {
        database.close();
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    }
  });

  test('exports deterministic v1 data and restores portable identities across a real SQLite reopen', () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-reading-data-'));
    const path = join(directory, 'reader.sqlite');
    const canonicalUrl = normalizeFeedUrl('https://example.com/feed?b=2&a=1');

    try {
      const first = createDatabase({ path });
      first.initialize();
      first.connection
        .query('INSERT INTO folders (id, parent_id, name, path_key, created_at_ms) VALUES (?, ?, ?, ?, ?)')
        .run('folder-old', null, 'Reading', '["Reading"]', 1);
      createFeedRepository(first.connection).createFeed(
        feed('feed-old', canonicalUrl, 'folder-old'),
        [entry('entry-old', 'feed-old', 'source:one')],
        { validators: { etag: null, lastModified: null } },
      );
      first.connection
        .query(
          `UPDATE entry_reading_states
           SET read_at_ms = 10, starred_at_ms = 11, saved_for_later_at_ms = NULL, archived_at_ms = 12
           WHERE entry_id = ?`,
        )
        .run('entry-old');
      first.connection
        .query('INSERT INTO entry_reading_positions (entry_id, progress, updated_at_ms) VALUES (?, ?, ?)')
        .run('entry-old', 0.75, 20);
      first.connection
        .query(
          `INSERT INTO reading_scope_positions
             (scope_key, scope_kind, scope_ref_id, anchor_entry_id, updated_at_ms)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run('["folder","folder-old"]', 'folder', 'folder-old', 'entry-old', 30);

      const exported = serviceFor(first.connection, 500).export();
      expect(exported.document.endsWith('\n')).toBe(true);
      expect(parseReadingDataDocument(exported.document)).toMatchObject({
        exportedAtMs: 500,
        entries: [
          {
            identity: { feedUrl: canonicalUrl, sourceKey: 'source:one' },
            state: { isArchived: true, isRead: true, isSavedForLater: false },
            articleProgress: 0.75,
          },
        ],
        scopePositions: [
          {
            scope: { kind: 'folder', folderPath: ['Reading'] },
            anchorIdentity: { feedUrl: canonicalUrl, sourceKey: 'source:one' },
          },
        ],
      });
      first.close();

      const reopened = createDatabase({ path });
      reopened.initialize();
      expect(serviceFor(reopened.connection, 500).export().document).toBe(exported.document);
      reopened.close();

      const targetPath = join(directory, 'target.sqlite');
      const target = createDatabase({ path: targetPath });
      target.initialize();
      target.connection
        .query('INSERT INTO folders (id, parent_id, name, path_key, created_at_ms) VALUES (?, ?, ?, ?, ?)')
        .run('folder-new', null, 'Reading', '["Reading"]', 1);
      createFeedRepository(target.connection).createFeed(
        feed('feed-new', canonicalUrl, 'folder-new'),
        [entry('entry-new', 'feed-new', 'source:one'), entry('entry-local-only', 'feed-new', 'source:local')],
        { validators: { etag: null, lastModified: null } },
      );
      const before = snapshot(target.connection);
      let networkRequests = 0;
      const originalFetch = globalThis.fetch;
      globalThis.fetch = ((..._args: Parameters<typeof fetch>) => {
        networkRequests += 1;
        throw new Error('Reading data flow must not access the network');
      }) as unknown as typeof fetch;
      try {
        const service = serviceFor(target.connection, 900);
        const preview = service.preview(exported.document);
        expect(preview.summary).toEqual({ matchedCount: 2, changedCount: 2, unchangedCount: 0, unmatchedCount: 0 });
        expect(snapshot(target.connection)).toBe(before);
        expect(networkRequests).toBe(0);

        const result = service.restore(exported.document);
        expect(result.summary.changedCount).toBe(2);
        expect(
          target.connection
            .query(
              `SELECT read_at_ms, starred_at_ms, saved_for_later_at_ms, archived_at_ms
               FROM entry_reading_states WHERE entry_id = ?`,
            )
            .get('entry-new'),
        ).toEqual({ read_at_ms: 10, starred_at_ms: 11, saved_for_later_at_ms: null, archived_at_ms: 12 });
        expect(
          target.connection.query('SELECT progress FROM entry_reading_positions WHERE entry_id = ?').get('entry-new'),
        ).toEqual({ progress: 0.75 });
        expect(
          target.connection
            .query('SELECT anchor_entry_id FROM reading_scope_positions WHERE scope_key = ?')
            .get('["folder","folder-new"]'),
        ).toEqual({ anchor_entry_id: 'entry-new' });
        expect(
          target.connection
            .query('SELECT read_at_ms FROM entry_reading_states WHERE entry_id = ?')
            .get('entry-local-only'),
        ).toEqual({ read_at_ms: null });
        expect(service.restore(exported.document).summary.changedCount).toBe(0);
        expect(networkRequests).toBe(0);
      } finally {
        globalThis.fetch = originalFetch;
        target.close();
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('authoritatively clears false/null facts, reports unmatched items and leaves absent local facts unchanged', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const url = normalizeFeedUrl('https://example.com/feed');
    createFeedRepository(database.connection).createFeed(
      feed('feed-1', url),
      [entry('entry-1', 'feed-1', 'one'), entry('entry-local', 'feed-1', 'local')],
      { validators: { etag: null, lastModified: null } },
    );
    database.connection
      .query(
        `UPDATE entry_reading_states
         SET read_at_ms = 1, starred_at_ms = 2, saved_for_later_at_ms = 3
         WHERE entry_id = 'entry-1'`,
      )
      .run();
    database.connection
      .query('UPDATE entry_reading_states SET starred_at_ms = 99 WHERE entry_id = ?')
      .run('entry-local');
    database.connection
      .query('INSERT INTO entry_reading_positions (entry_id, progress, updated_at_ms) VALUES (?, ?, ?)')
      .run('entry-1', 0.8, 1);
    database.connection
      .query(
        `INSERT INTO reading_scope_positions
           (scope_key, scope_kind, scope_ref_id, anchor_entry_id, updated_at_ms)
         VALUES ('["inbox"]', 'inbox', NULL, 'entry-1', 1)`,
      )
      .run();

    const document: ReadingDataDocument = {
      format: 'agent-collab-reading-data',
      version: 1,
      exportedAtMs: 1,
      entries: [
        {
          identity: { feedUrl: url, sourceKey: 'one' },
          state: {
            isRead: false,
            readAtMs: null,
            isStarred: false,
            starredAtMs: null,
            isSavedForLater: false,
            savedForLaterAtMs: null,
            isArchived: false,
            archivedAtMs: null,
          },
          articleProgress: null,
        },
        {
          identity: { feedUrl: 'https://missing.example/feed', sourceKey: 'missing' },
          state: {
            isRead: false,
            readAtMs: null,
            isStarred: false,
            starredAtMs: null,
            isSavedForLater: false,
            savedForLaterAtMs: null,
            isArchived: false,
            archivedAtMs: null,
          },
          articleProgress: null,
        },
      ],
      scopePositions: [
        { scope: { kind: 'inbox' }, anchorIdentity: null },
        { scope: { kind: 'folder', folderPath: ['Missing'] }, anchorIdentity: null },
        {
          scope: { kind: 'feed', feedUrl: url },
          anchorIdentity: { feedUrl: 'https://missing.example/feed', sourceKey: 'missing' },
        },
      ],
    };
    const service = serviceFor(database.connection);
    const result = service.restore(serializeReadingDataDocument(document));

    expect(result.summary).toEqual({ matchedCount: 2, changedCount: 2, unchangedCount: 0, unmatchedCount: 3 });
    expect(result.entries.find((item) => item.status === 'unmatched')?.identity.sourceKey).toBe('missing');
    expect(result.scopePositions.map((item) => item.status)).toEqual([
      'unmatched-anchor',
      'unmatched-scope',
      'changed',
    ]);
    expect(
      database.connection
        .query('SELECT read_at_ms, starred_at_ms, saved_for_later_at_ms FROM entry_reading_states WHERE entry_id = ?')
        .get('entry-1'),
    ).toEqual({ read_at_ms: null, starred_at_ms: null, saved_for_later_at_ms: null });
    expect(
      database.connection.query('SELECT * FROM entry_reading_positions WHERE entry_id = ?').get('entry-1'),
    ).toBeNull();
    expect(
      database.connection.query('SELECT * FROM reading_scope_positions WHERE scope_key = ?').get('["inbox"]'),
    ).toBeNull();
    expect(
      database.connection.query('SELECT starred_at_ms FROM entry_reading_states WHERE entry_id = ?').get('entry-local'),
    ).toEqual({ starred_at_ms: 99 });
    database.close();
  });

  test('rolls back the entire restore transaction when a later write fails', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const url = normalizeFeedUrl('https://example.com/feed');
    createFeedRepository(database.connection).createFeed(
      feed('feed-1', url),
      [entry('entry-1', 'feed-1', 'one'), entry('entry-2', 'feed-1', 'two')],
      { validators: { etag: null, lastModified: null } },
    );
    const document = parseReadingDataDocument(
      serializeReadingDataDocument({
        format: 'agent-collab-reading-data',
        version: 1,
        exportedAtMs: 1,
        entries: ['one', 'two'].map((sourceKey) => ({
          identity: { feedUrl: url, sourceKey },
          state: {
            isRead: true,
            readAtMs: 10,
            isStarred: false,
            starredAtMs: null,
            isSavedForLater: false,
            savedForLaterAtMs: null,
            isArchived: false,
            archivedAtMs: null,
          },
          articleProgress: null,
        })),
        scopePositions: [],
      }),
    );
    database.connection.run(`
      CREATE TRIGGER reject_second_restore
      BEFORE UPDATE ON entry_reading_states
      WHEN NEW.entry_id = 'entry-2'
      BEGIN
        SELECT RAISE(ABORT, 'restore rejected');
      END
    `);
    const before = snapshot(database.connection);

    expect(() => serviceFor(database.connection).restore(serializeReadingDataDocument(document))).toThrow(
      'restore rejected',
    );
    expect(snapshot(database.connection)).toBe(before);
    database.close();
  });

  test('normalizes portable Feed URLs before rejecting duplicate entry identities and scopes', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const document: ReadingDataDocument = {
      format: 'agent-collab-reading-data',
      version: 1,
      exportedAtMs: 1,
      entries: [
        {
          identity: { feedUrl: 'https://example.com/feed?b=2&a=1', sourceKey: 'same' },
          state: {
            isRead: false,
            readAtMs: null,
            isStarred: false,
            starredAtMs: null,
            isSavedForLater: false,
            savedForLaterAtMs: null,
            isArchived: false,
            archivedAtMs: null,
          },
          articleProgress: null,
        },
        {
          identity: { feedUrl: 'https://example.com/feed?a=1&b=2', sourceKey: 'same' },
          state: {
            isRead: false,
            readAtMs: null,
            isStarred: false,
            starredAtMs: null,
            isSavedForLater: false,
            savedForLaterAtMs: null,
            isArchived: false,
            archivedAtMs: null,
          },
          articleProgress: null,
        },
      ],
      scopePositions: [
        { scope: { kind: 'feed', feedUrl: 'https://example.com/feed?b=2&a=1' }, anchorIdentity: null },
        { scope: { kind: 'feed', feedUrl: 'https://example.com/feed?a=1&b=2' }, anchorIdentity: null },
      ],
    };

    const service = serviceFor(database.connection);
    expect(() => service.preview(JSON.stringify({ ...document, scopePositions: [] }))).toThrow(
      'duplicate entry identity',
    );
    expect(() => service.preview(JSON.stringify({ ...document, entries: [] }))).toThrow('duplicate scope');
    database.close();
  });
});
