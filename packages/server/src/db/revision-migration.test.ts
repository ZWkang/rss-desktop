import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, test } from 'bun:test';

import { createDatabase } from './client';
import { createFeedRepository } from './feed-repository';
import { ENTRY_REVISION_MIGRATION_ID, SCHEMA_MIGRATIONS, SCHEMA_MIGRATIONS_TABLE_SQL } from './schema';
import { EntryRevisionIntegrityError, materializeEntryRevisions } from '../revision/materializer';
import { createEntryRevisionId } from '../revision/semantic';
import type { Entry, Feed } from '@agent-collab/contracts';

const FEED: Feed = {
  id: 'feed-009',
  url: 'https://example.com/feed.xml',
  siteUrl: null,
  title: 'Legacy Feed',
  description: null,
  format: 'rss',
  folderId: null,
  lastCheckedAtMs: 1,
  lastSuccessfulAtMs: 1,
  lastHttpStatus: 200,
  consecutiveFailureCount: 0,
  lastError: null,
  entryCount: 1,
  createdAtMs: 1,
};

const ENTRY: Entry = {
  id: 'entry-009',
  feedId: FEED.id,
  sourceKey: 'source-009',
  url: 'https://example.com/posts/009',
  title: 'Legacy Entry',
  author: 'Author',
  summary: 'Summary',
  contentHtml: '<p>Visible body</p><script>hidden()</script>',
  contentText: null,
  publishedAtMs: 2,
  updatedAtMs: 3,
  createdAtMs: 4,
};

describe('010 entry revision migration', () => {
  test('upgrades a real 009 file with a stable initial identity and preserves all P2 facts across reopen', () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-revision-009-upgrade-'));
    const databasePath = join(directory, 'reader.sqlite');
    try {
      const legacy = createDatabase({ path: databasePath });
      applyMigrationsBefore010(legacy.connection);
      insertLegacyFacts(legacy.connection);
      legacy.close();

      const upgraded = createDatabase({ path: databasePath });
      upgraded.initialize();
      upgraded.initialize();
      const firstRevision = upgraded.connection
        .query<
          {
            id: string;
            entry_id: string;
            sequence_no: number;
            content_hash: string;
            source_kind: string;
            source_updated_at_ms: number;
            discovered_at_ms: number;
            is_current: number;
            title: string;
            content_html: string;
          },
          []
        >(
          `SELECT id, entry_id, sequence_no, content_hash, source_kind,
                  source_updated_at_ms, discovered_at_ms, is_current, title, content_html
             FROM entry_revisions`,
        )
        .get();
      expect(firstRevision).toMatchObject({
        entry_id: ENTRY.id,
        sequence_no: 1,
        source_kind: 'feed',
        source_updated_at_ms: ENTRY.updatedAtMs,
        discovered_at_ms: ENTRY.createdAtMs,
        is_current: 1,
        title: ENTRY.title,
        content_html: ENTRY.contentHtml,
      });
      expect(firstRevision?.id).toMatch(/^[0-9a-f]{64}$/u);
      expect(firstRevision?.content_hash).toMatch(/^[0-9a-f]{64}$/u);
      expect(
        upgraded.connection
          .query<
            {
              read_at_ms: number;
              starred_at_ms: number;
              saved_for_later_at_ms: number;
              archived_at_ms: null;
            },
            []
          >(
            `SELECT read_at_ms, starred_at_ms, saved_for_later_at_ms, archived_at_ms
               FROM entry_reading_states WHERE entry_id = 'entry-009'`,
          )
          .get(),
      ).toEqual({ read_at_ms: 10, starred_at_ms: 11, saved_for_later_at_ms: 12, archived_at_ms: null });
      expect(
        upgraded.connection
          .query<{ progress: number; updated_at_ms: number }, []>(
            `SELECT progress, updated_at_ms FROM entry_reading_positions WHERE entry_id = 'entry-009'`,
          )
          .get(),
      ).toEqual({ progress: 0.625, updated_at_ms: 13 });
      expect(
        upgraded.connection
          .query<{ anchor_entry_id: string; updated_at_ms: number }, []>(
            `SELECT anchor_entry_id, updated_at_ms FROM reading_scope_positions WHERE scope_key = 'inbox'`,
          )
          .get(),
      ).toEqual({ anchor_entry_id: ENTRY.id, updated_at_ms: 14 });
      expect(
        upgraded.connection
          .query<{ title_text: string; html_text: string }, []>(
            `SELECT title_text, html_text FROM entry_search_documents WHERE entry_id = 'entry-009'`,
          )
          .get(),
      ).toEqual({ title_text: 'legacy entry', html_text: 'visible body' });
      expect(
        upgraded.connection
          .query<{ count: number }, string>('SELECT COUNT(*) AS count FROM schema_migrations WHERE id = ?')
          .get(ENTRY_REVISION_MIGRATION_ID)?.count,
      ).toBe(1);
      upgraded.close();

      const reopened = createDatabase({ path: databasePath });
      reopened.initialize();
      expect(reopened.connection.query<{ id: string }, []>('SELECT id FROM entry_revisions').get()?.id).toBe(
        firstRevision?.id,
      );
      reopened.connection.query('DELETE FROM feeds WHERE id = ?').run(FEED.id);
      expect(
        reopened.connection.query<{ count: number }, []>('SELECT COUNT(*) AS count FROM entry_revisions').get()?.count,
      ).toBe(0);
      reopened.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('rolls back all backfill rows when revision materialization fails', () => {
    const database = createDatabase({ path: ':memory:' });
    try {
      applyMigrationsBefore010(database.connection);
      insertLegacyFacts(database.connection);
      database.connection
        .query(
          `INSERT INTO entries (
          id, feed_id, source_key, url, title, author, summary,
          content_html, content_text, published_at_ms, updated_at_ms, created_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run('entry-second', FEED.id, 'source-second', null, 'Second', null, null, null, null, null, null, 5);
      database.connection
        .query('INSERT INTO entry_reading_states (entry_id, read_at_ms) VALUES (?, ?)')
        .run('entry-second', 5);
      database.connection
        .query(
          `INSERT INTO entry_search_documents (
            entry_id, title_text, author_text, feed_title_text, summary_text, content_text, html_text
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run('entry-second', 'second', '', 'legacy feed', '', '', '');
      for (const migration of SCHEMA_MIGRATIONS) {
        if (migration.id !== ENTRY_REVISION_MIGRATION_ID) continue;
        for (const statement of migration.statements) database.connection.run(statement);
        database.connection
          .query('INSERT INTO schema_migrations (id, applied_at_ms) VALUES (?, ?)')
          .run(migration.id, 10);
      }
      database.connection.run(`
        CREATE TRIGGER reject_second_revision
        BEFORE INSERT ON entry_revisions
        WHEN NEW.entry_id = 'entry-second'
        BEGIN
          SELECT RAISE(ABORT, 'revision backfill rejected');
        END
      `);

      expect(() => materializeEntryRevisions(database.connection)).toThrow('revision backfill rejected');
      expect(
        database.connection.query<{ count: number }, []>('SELECT COUNT(*) AS count FROM entry_revisions').get()?.count,
      ).toBe(0);
    } finally {
      database.close();
    }
  });

  test('refuses damaged revision hash, identity, current selection, sequence, snapshot, and orphan rows', () => {
    for (const [name, corrupt] of corruptionCases()) {
      const database = createDatabase({ path: ':memory:' });
      database.initialize();
      try {
        createFeedRepository(database.connection).createFeed(FEED, [ENTRY], {
          validators: { etag: null, lastModified: null },
        });
        corrupt(database.connection);
        expect(() => database.initialize(), name).toThrow(EntryRevisionIntegrityError);
      } finally {
        database.close();
      }
    }
  });

  test('refuses a missing revision after migration instead of recreating lost history as sequence one', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    try {
      createFeedRepository(database.connection).createFeed(FEED, [ENTRY], {
        validators: { etag: null, lastModified: null },
      });
      database.connection.query('DELETE FROM entry_revisions WHERE entry_id = ?').run(ENTRY.id);

      let failure: unknown;
      try {
        database.initialize();
      } catch (error) {
        failure = error;
      }
      expect(failure).toBeInstanceOf(EntryRevisionIntegrityError);
      expect(failure).toMatchObject({
        code: 'ENTRY_REVISION_MISSING',
        entryId: ENTRY.id,
      });
      expect(
        database.connection
          .query<{ count: number }, string>('SELECT COUNT(*) AS count FROM entry_revisions WHERE entry_id = ?')
          .get(ENTRY.id)?.count,
      ).toBe(0);
    } finally {
      database.close();
    }
  });
});

function applyMigrationsBefore010(connection: import('bun:sqlite').Database): void {
  connection.run(SCHEMA_MIGRATIONS_TABLE_SQL);
  const recordMigration = connection.query('INSERT INTO schema_migrations (id, applied_at_ms) VALUES (?, ?)');
  for (const [index, migration] of SCHEMA_MIGRATIONS.entries()) {
    if (migration.id === ENTRY_REVISION_MIGRATION_ID) break;
    for (const statement of migration.statements) connection.run(statement);
    recordMigration.run(migration.id, index + 1);
  }
}

function insertLegacyFacts(connection: import('bun:sqlite').Database): void {
  connection
    .query(
      `INSERT INTO feeds (
        id, url, site_url, title, description, format, folder_id,
        last_checked_at_ms, last_successful_at_ms, etag, last_modified,
        last_http_status, consecutive_failure_count, last_error_code,
        last_error_message, last_error_at_ms, created_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      FEED.id,
      FEED.url,
      FEED.siteUrl,
      FEED.title,
      FEED.description,
      FEED.format,
      FEED.folderId,
      FEED.lastCheckedAtMs,
      FEED.lastSuccessfulAtMs,
      null,
      null,
      FEED.lastHttpStatus,
      FEED.consecutiveFailureCount,
      null,
      null,
      null,
      FEED.createdAtMs,
    );
  connection
    .query(
      `INSERT INTO entries (
        id, feed_id, source_key, url, title, author, summary,
        content_html, content_text, published_at_ms, updated_at_ms, created_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      ENTRY.id,
      ENTRY.feedId,
      ENTRY.sourceKey,
      ENTRY.url,
      ENTRY.title,
      ENTRY.author,
      ENTRY.summary,
      ENTRY.contentHtml,
      ENTRY.contentText,
      ENTRY.publishedAtMs,
      ENTRY.updatedAtMs,
      ENTRY.createdAtMs,
    );
  connection
    .query(
      `INSERT INTO entry_reading_states (
        entry_id, read_at_ms, starred_at_ms, saved_for_later_at_ms, archived_at_ms
      ) VALUES (?, ?, ?, ?, ?)`,
    )
    .run(ENTRY.id, 10, 11, 12, null);
  connection
    .query('INSERT INTO entry_reading_positions (entry_id, progress, updated_at_ms) VALUES (?, ?, ?)')
    .run(ENTRY.id, 0.625, 13);
  connection
    .query(
      `INSERT INTO reading_scope_positions (
        scope_key, scope_kind, scope_ref_id, anchor_entry_id, updated_at_ms
      ) VALUES (?, ?, ?, ?, ?)`,
    )
    .run('inbox', 'inbox', null, ENTRY.id, 14);
  connection
    .query(
      `INSERT INTO entry_search_documents (
        entry_id, title_text, author_text, feed_title_text, summary_text, content_text, html_text
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(ENTRY.id, 'legacy entry', 'author', 'legacy feed', 'summary', '', 'visible body');
}

function corruptionCases(): readonly [string, (connection: import('bun:sqlite').Database) => void][] {
  return [
    [
      'hash',
      (connection) => {
        connection.query(`UPDATE entry_revisions SET content_hash = ?`).run('0'.repeat(64));
      },
    ],
    [
      'identity',
      (connection) => {
        connection.query(`UPDATE entry_revisions SET id = ?`).run('1'.repeat(64));
      },
    ],
    [
      'current',
      (connection) => {
        connection.run(`UPDATE entry_revisions SET is_current = 0`);
      },
    ],
    [
      'multiple current',
      (connection) => {
        const first = connection.query<{ content_hash: string }, []>('SELECT content_hash FROM entry_revisions').get();
        if (first === null) throw new Error('Expected seeded revision');
        connection.run('DROP INDEX entry_revisions_one_current_idx');
        connection
          .query(
            `INSERT INTO entry_revisions (
              id, entry_id, sequence_no, content_hash, source_kind,
              source_updated_at_ms, discovered_at_ms, is_current,
              url, title, author, summary, content_html, content_text,
              published_at_ms, updated_at_ms
            )
            SELECT ?, entry_id, 2, content_hash, source_kind,
                   source_updated_at_ms, discovered_at_ms + 1, 1,
                   url, title, author, summary, content_html, content_text,
                   published_at_ms, updated_at_ms
              FROM entry_revisions WHERE sequence_no = 1`,
          )
          .run(createEntryRevisionId(ENTRY.id, 2, first.content_hash));
      },
    ],
    [
      'sequence',
      (connection) => {
        connection.run(`UPDATE entry_revisions SET sequence_no = 2`);
      },
    ],
    [
      'snapshot',
      (connection) => {
        connection.run(`UPDATE entry_revisions SET title = 'Wrong title'`);
      },
    ],
    [
      'source timestamp',
      (connection) => {
        connection.run(`UPDATE entry_revisions SET source_updated_at_ms = NULL`);
      },
    ],
    [
      'orphan',
      (connection) => {
        connection.run('PRAGMA foreign_keys = OFF');
        connection
          .query(
            `INSERT INTO entry_revisions (
              id, entry_id, sequence_no, content_hash, source_kind,
              source_updated_at_ms, discovered_at_ms, is_current,
              url, title, author, summary, content_html, content_text,
              published_at_ms, updated_at_ms
            )
            SELECT ?, 'missing-entry', 1, content_hash, 'feed',
                   NULL, discovered_at_ms, 1, NULL, 'Orphan', NULL, NULL, NULL, NULL, NULL, NULL
              FROM entry_revisions LIMIT 1`,
          )
          .run('2'.repeat(64));
        connection.run('PRAGMA foreign_keys = ON');
      },
    ],
  ];
}
