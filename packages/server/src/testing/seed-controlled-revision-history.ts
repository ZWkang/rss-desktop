import { createDatabase, type AgentCollabDatabase } from '../db/client';
import { createFeedRepository } from '../db/feed-repository';
import { createRevisionRepository } from '../db/revision-repository';
import { createDuplicateGroupService } from '../duplicate/service';
import type { FeedAddressPolicy } from '../feed/fetcher';
import { createFeedService } from '../feed/service';

export type ControlledRevisionSeed = {
  duplicateFeedTitle: string;
  duplicateGroupCount: number;
  duplicateMemberCount: number;
  entryTitle: string;
  feedTitle: string;
  sequenceNumbers: number[];
};

const FEED_TITLE = '受控修订 Feed';
const DUPLICATE_FEED_TITLE = '受控重复 Feed';
const ENTRY_TITLE = '受控修订文章';
const STABLE_BODY_SUFFIX = '用于验证近重复聚合的稳定正文片段。'.repeat(8);
const allowControlledFixtureAddress: FeedAddressPolicy = {
  assertAllowed: async () => {},
};

export async function seedControlledRevisionHistory(databasePath: string): Promise<ControlledRevisionSeed> {
  if (databasePath.length === 0) {
    throw new Error('Controlled revision seed requires a database path');
  }

  let body = '<p>Alpha</p>';
  let sourceUpdatedAt = '2025-07-16T00:00:00.000Z';
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      const url = new URL(request.url);
      const isRevisionFeed = url.pathname === '/revision-feed';
      const isDuplicateFeed = url.pathname === '/duplicate-feed';
      if (!isRevisionFeed && !isDuplicateFeed) {
        return new Response('not found', { status: 404 });
      }
      return Response.json({
        version: 'https://jsonfeed.org/version/1.1',
        title: isDuplicateFeed ? DUPLICATE_FEED_TITLE : FEED_TITLE,
        home_page_url: isDuplicateFeed
          ? 'https://example.com/controlled-duplicate-feed'
          : 'https://example.com/controlled-revision-feed',
        items: [
          {
            id: isDuplicateFeed ? 'controlled-duplicate-entry' : 'controlled-revision-entry',
            url: isDuplicateFeed
              ? 'https://example.com/controlled-duplicate-entry'
              : 'https://example.com/controlled-revision-entry',
            title: ENTRY_TITLE,
            content_html: body,
            date_modified: sourceUpdatedAt,
          },
        ],
      });
    },
  });
  let database: AgentCollabDatabase | null = null;

  try {
    database = createDatabase({ path: databasePath });
    database.initialize();
    const feedRepository = createFeedRepository(database.connection);
    const service = createFeedService({
      repository: feedRepository,
      addressPolicy: allowControlledFixtureAddress,
    });
    const feedUrl = `http://${server.hostname}:${server.port}/revision-feed`;

    body = `<p>Alpha</p><p>${STABLE_BODY_SUFFIX}</p>`;
    const created = await service.createFeed({ url: feedUrl });
    assertMutationCounts('A', created, { inserted: 1, revised: 0, unchanged: 0 });
    const stableEntry = feedRepository.listEntries(created.feed.id, { limit: 10 }).entries[0];
    if (stableEntry === undefined) {
      throw new Error('Controlled revision seed did not persist its initial entry');
    }

    sourceUpdatedAt = '2025-07-17T00:00:00.000Z';
    const timestampOnly = await service.refreshFeed(created.feed.id);
    assertMutationCounts('timestamp-only A', timestampOnly, { inserted: 0, revised: 0, unchanged: 1 });

    body = `<p>Beta</p><p>${STABLE_BODY_SUFFIX}</p>`;
    const revised = await service.refreshFeed(created.feed.id);
    assertMutationCounts('B', revised, { inserted: 0, revised: 1, unchanged: 0 });

    body = `<article data-layout="changed"> Alpha </article><p>${STABLE_BODY_SUFFIX}</p>`;
    sourceUpdatedAt = '2025-07-18T00:00:00.000Z';
    const reverted = await service.refreshFeed(created.feed.id);
    assertMutationCounts('reverted A', reverted, { inserted: 0, revised: 1, unchanged: 0 });

    const revisionRepository = createRevisionRepository(database.connection);
    const revisions = revisionRepository.listRevisions(stableEntry.id, { limit: 20 })?.revisions;
    if (revisions === undefined) {
      throw new Error('Controlled revision seed could not read the persisted entry revisions');
    }
    const sequenceNumbers = revisions.map((revision) => revision.sequenceNo);
    if (sequenceNumbers.join(',') !== '3,2,1') {
      throw new Error(`Controlled revision seed produced unexpected sequences: ${sequenceNumbers.join(',')}`);
    }
    const current = revisions[0];
    if (current === undefined || !current.isCurrent) {
      throw new Error('Controlled revision seed did not mark sequence 3 as current');
    }
    const detail = revisionRepository.getRevisionDetail(stableEntry.id, current.id);
    if (detail === null || detail.revision.bodyText !== `Alpha ${STABLE_BODY_SUFFIX}`) {
      throw new Error('Controlled revision seed did not restore visible content A as the current snapshot');
    }
    const bodyDiff = detail.diff.find((field) => field.field === 'body');
    const previousBody = bodyDiff?.segments
      .filter((segment) => segment.kind !== 'insert')
      .map((segment) => segment.text)
      .join('');
    const currentBody = bodyDiff?.segments
      .filter((segment) => segment.kind !== 'delete')
      .map((segment) => segment.text)
      .join('');
    if (previousBody !== `Beta ${STABLE_BODY_SUFFIX}` || currentBody !== `Alpha ${STABLE_BODY_SUFFIX}`) {
      throw new Error('Controlled revision seed did not persist the B → A visible diff');
    }

    const duplicateCreated = await service.createFeed({
      url: `http://${server.hostname}:${server.port}/duplicate-feed`,
    });
    assertMutationCounts('duplicate A', duplicateCreated, { inserted: 1, revised: 0, unchanged: 0 });
    const duplicateGroups = createDuplicateGroupService({ connection: database.connection });
    const duplicateStatus = await duplicateGroups.rebuild();
    if (duplicateStatus.availability !== 'available' || duplicateStatus.groupCount !== 1) {
      throw new Error('Controlled revision seed did not build one duplicate group');
    }
    const duplicateGroup = duplicateGroups.listGroups({ limit: 20 }).groups[0];
    if (duplicateGroup === undefined || duplicateGroup.members.length !== 2) {
      throw new Error('Controlled revision seed did not build a two-member duplicate group');
    }

    return {
      duplicateFeedTitle: duplicateCreated.feed.title,
      duplicateGroupCount: duplicateStatus.groupCount,
      duplicateMemberCount: duplicateGroup.members.length,
      entryTitle: stableEntry.title,
      feedTitle: created.feed.title,
      sequenceNumbers,
    };
  } finally {
    database?.close();
    await server.stop(true);
  }
}

function assertMutationCounts(
  stage: string,
  result: {
    insertedEntryCount: number;
    revisedEntryCount: number;
    unchangedEntryCount: number;
  },
  expected: { inserted: number; revised: number; unchanged: number },
): void {
  const actual = [result.insertedEntryCount, result.revisedEntryCount, result.unchangedEntryCount];
  const target = [expected.inserted, expected.revised, expected.unchanged];
  if (actual.some((value, index) => value !== target[index])) {
    throw new Error(
      `Controlled revision seed ${stage} counts mismatch: expected ${target.join('/')}, received ${actual.join('/')}`,
    );
  }
}

if (import.meta.main) {
  const databasePath = process.argv[2];
  if (databasePath === undefined) {
    throw new Error('Usage: bun seed-controlled-revision-history.ts <database-path>');
  }
  const result = await seedControlledRevisionHistory(databasePath);
  process.stdout.write(`${JSON.stringify(result)}\n`);
}
