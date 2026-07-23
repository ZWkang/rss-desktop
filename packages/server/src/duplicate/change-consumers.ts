import type { Database } from 'bun:sqlite';

import type { FeedWriteTransactionConsumer } from '../db/feed-repository';
import type { EffectiveContentChangedConsumer } from '../db/content-repository';

export type CreateDuplicateGroupFeedConsumerOptions = {
  now?: () => number;
};

export function createDuplicateGroupFeedTransactionConsumer(
  options: CreateDuplicateGroupFeedConsumerOptions = {},
): FeedWriteTransactionConsumer {
  const now = options.now ?? Date.now;
  return ({ connection, changeSet }) => {
    if (changeSet.insertedEntryIds.length === 0 && changeSet.revisedEntryIds.length === 0) return;
    markDuplicateProjectionDirty(connection, now());
  };
}

export function createDuplicateEffectiveContentChangedConsumer(): EffectiveContentChangedConsumer {
  return ({ connection, changedAtMs }) => {
    markDuplicateProjectionDirty(connection, changedAtMs);
  };
}

function markDuplicateProjectionDirty(connection: Database, atMs: number): void {
  const result = connection
    .query(
      `UPDATE duplicate_group_state
       SET dirty = 1, dirty_at_ms = ?
       WHERE singleton_id = 1`,
    )
    .run(atMs);
  if (result.changes !== 1) throw new Error('Duplicate group state is missing');
}
