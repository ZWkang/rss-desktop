import { normalizeAdvancedSearchText } from './lexical-tokenizer';
import {
  markAdvancedSearchDirtyEntries,
  readAdvancedSearchIndexState,
  type AdvancedSearchDirtyReason,
} from './generation-state';
import type { FeedWriteTransactionConsumer } from '../db/feed-repository';

export function createAdvancedSearchFeedTransactionConsumer(
  options: { now?: () => number } = {},
): FeedWriteTransactionConsumer {
  const now = options.now ?? Date.now;
  return ({ connection, feedId, changeSet, feedTitleChanged }) => {
    const reasons = new Map<string, AdvancedSearchDirtyReason>();
    for (const entryId of changeSet.insertedEntryIds) reasons.set(entryId, 'entry-created');
    for (const entryId of changeSet.revisedEntryIds) reasons.set(entryId, 'entry-revised');

    const state = readAdvancedSearchIndexState(connection);
    const activeGeneration = state.active_lexical_build_generation ?? state.active_semantic_build_generation;
    if (activeGeneration !== null) {
      const feedTitle = connection
        .query<{ title: string }, string>('SELECT title FROM feeds WHERE id = ?')
        .get(feedId)?.title;
      if (feedTitle === undefined) throw new Error(`Feed missing during advanced search projection: ${feedId}`);
      const normalizedFeedTitle = normalizeAdvancedSearchText(feedTitle);
      const mismatches = connection
        .query<{ id: string }, [string, string, string]>(
          `SELECT entries.id
           FROM entries
           LEFT JOIN entry_search_index_documents AS manifests
             ON manifests.entry_id = entries.id
            AND manifests.build_generation = ?
           WHERE entries.feed_id = ?
             AND (
               manifests.entry_id IS NULL
               OR manifests.feed_title_text <> ?
             )
           ORDER BY entries.id ASC`,
        )
        .all(activeGeneration, feedId, normalizedFeedTitle);
      for (const mismatch of mismatches) {
        if (!reasons.has(mismatch.id)) reasons.set(mismatch.id, 'feed-title-changed');
      }
    }
    if (feedTitleChanged) {
      const feedEntryIds = connection
        .query<{ id: string }, string>('SELECT id FROM entries WHERE feed_id = ? ORDER BY id ASC')
        .all(feedId);
      for (const entry of feedEntryIds) {
        if (!reasons.has(entry.id)) reasons.set(entry.id, 'feed-title-changed');
      }
    }

    markAdvancedSearchDirtyEntries(
      connection,
      [...reasons].map(([entryId, reason]) => ({ entryId, reason })),
      now(),
    );
  };
}
