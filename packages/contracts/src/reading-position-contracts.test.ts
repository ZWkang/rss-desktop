import { describe, expect, test } from 'bun:test';

import {
  canonicalizeReadingScope,
  entryReadingPositionResponseSchema,
  readingAnchorWindowResponseSchema,
  readingScopePositionResponseSchema,
  readingScopePositionSchema,
  saveEntryReadingPositionRequestSchema,
  saveReadingScopePositionRequestSchema,
} from './index';

const scope = { kind: 'folder' as const, folderId: 'folder / one' };

describe('reading position contracts', () => {
  test('validates relative entry progress and nullable read results', () => {
    expect(saveEntryReadingPositionRequestSchema.parse({ progress: 0.625 })).toEqual({ progress: 0.625 });
    expect(() => saveEntryReadingPositionRequestSchema.parse({ progress: -0.01 })).toThrow();
    expect(() => saveEntryReadingPositionRequestSchema.parse({ progress: 1.01 })).toThrow();
    expect(() => saveEntryReadingPositionRequestSchema.parse({ progress: Number.NaN })).toThrow();

    expect(
      entryReadingPositionResponseSchema.parse({
        success: true,
        data: { position: { entryId: 'entry-1', progress: 0.625, updatedAtMs: 42 } },
      }).data.position,
    ).toEqual({ entryId: 'entry-1', progress: 0.625, updatedAtMs: 42 });
    expect(
      entryReadingPositionResponseSchema.parse({ success: true, data: { position: null } }).data.position,
    ).toBeNull();
  });

  test('canonicalizes all stable scopes without colliding ids and rejects search-shaped scopes', () => {
    const keys = [
      canonicalizeReadingScope({ kind: 'inbox' }),
      canonicalizeReadingScope({ kind: 'unread' }),
      canonicalizeReadingScope({ kind: 'favorite' }),
      canonicalizeReadingScope({ kind: 'later' }),
      canonicalizeReadingScope({ kind: 'archive' }),
      canonicalizeReadingScope({ kind: 'feed', feedId: 'same/id' }),
      canonicalizeReadingScope({ kind: 'folder', folderId: 'same/id' }),
    ];
    expect(new Set(keys).size).toBe(keys.length);
    expect(canonicalizeReadingScope(scope)).toBe('["folder","folder / one"]');
    expect(() => canonicalizeReadingScope({ kind: 'search', query: 'rss' } as never)).toThrow();
  });

  test('binds scope positions to an explicit scope and anchor', () => {
    const request = saveReadingScopePositionRequestSchema.parse({ scope, anchorEntryId: 'entry-1' });
    expect(request).toEqual({ scope, anchorEntryId: 'entry-1' });
    expect(() =>
      saveReadingScopePositionRequestSchema.parse({ scope: { kind: 'feed', feedId: '' }, anchorEntryId: 'entry-1' }),
    ).toThrow();
    expect(() => saveReadingScopePositionRequestSchema.parse({ scope, anchorEntryId: '' })).toThrow();

    const position = readingScopePositionSchema.parse({
      scope,
      anchorEntryId: 'entry-1',
      updatedAtMs: 84,
    });
    expect(readingScopePositionResponseSchema.parse({ success: true, data: { position } }).data.position).toEqual(
      position,
    );
    expect(
      readingScopePositionResponseSchema.parse({ success: true, data: { position: null } }).data.position,
    ).toBeNull();
  });

  test('distinguishes an available anchor window from an unavailable anchor', () => {
    const state = {
      entryId: 'entry-1',
      isRead: false,
      readAtMs: null,
      isStarred: false,
      starredAtMs: null,
      isSavedForLater: false,
      savedForLaterAtMs: null,
      isArchived: false,
      archivedAtMs: null,
    };
    const entry = {
      id: 'entry-1',
      feedId: 'feed-1',
      sourceKey: 'source-1',
      url: null,
      title: 'Entry',
      author: null,
      summary: null,
      contentHtml: null,
      contentText: null,
      publishedAtMs: null,
      updatedAtMs: null,
      createdAtMs: 10,
    };
    expect(
      readingAnchorWindowResponseSchema.parse({
        success: true,
        data: {
          status: 'available',
          anchorEntryId: 'entry-1',
          entries: [{ entry, state }],
          nextCursor: 'cursor',
          hasNewerEntries: true,
        },
      }).data,
    ).toMatchObject({ status: 'available', anchorEntryId: 'entry-1', hasNewerEntries: true });
    expect(
      readingAnchorWindowResponseSchema.parse({
        success: true,
        data: { status: 'unavailable', anchorEntryId: 'entry-1' },
      }).data,
    ).toEqual({ status: 'unavailable', anchorEntryId: 'entry-1' });
    expect(() =>
      readingAnchorWindowResponseSchema.parse({
        success: true,
        data: { status: 'unavailable', anchorEntryId: 'entry-1', entries: [] },
      }),
    ).toThrow();
  });
});
