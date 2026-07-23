import { describe, expect, test } from 'bun:test';

import {
  canonicalizeReadingDataEntryIdentity,
  canonicalizeReadingDataScope,
  parseReadingDataDocument,
  readingDataDocumentSchema,
  serializeReadingDataDocument,
  type ReadingDataDocument,
} from './index';

const ENTRY = {
  identity: { feedUrl: 'https://example.com/feed.xml', sourceKey: 'source:entry-1' },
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
  articleProgress: 0.5,
} as const;

const DOCUMENT: ReadingDataDocument = {
  format: 'agent-collab-reading-data',
  version: 1,
  exportedAtMs: 100,
  entries: [ENTRY],
  scopePositions: [
    { scope: { kind: 'feed', feedUrl: ENTRY.identity.feedUrl }, anchorIdentity: null },
    { scope: { kind: 'folder', folderPath: ['Tech', 'News'] }, anchorIdentity: ENTRY.identity },
    { scope: { kind: 'inbox' }, anchorIdentity: ENTRY.identity },
  ],
};

describe('reading data v1 contracts', () => {
  test('accepts full and empty version 1 documents and round-trips strict JSON', () => {
    expect(readingDataDocumentSchema.parse(DOCUMENT)).toEqual(DOCUMENT);
    expect(readingDataDocumentSchema.parse({ ...DOCUMENT, entries: [], scopePositions: [] })).toEqual({
      ...DOCUMENT,
      entries: [],
      scopePositions: [],
    });
    expect(parseReadingDataDocument(serializeReadingDataDocument(DOCUMENT))).toEqual(DOCUMENT);
  });

  test('round-trips archived entries that are unread or saved for later', () => {
    const archivedUnreadState = {
      ...ENTRY.state,
      isRead: false,
      readAtMs: null,
      isArchived: true,
      archivedAtMs: 20,
    };
    const archivedLaterState = {
      ...ENTRY.state,
      isSavedForLater: true,
      savedForLaterAtMs: 19,
      isArchived: true,
      archivedAtMs: 20,
    };

    for (const state of [archivedUnreadState, archivedLaterState]) {
      const document = {
        ...DOCUMENT,
        entries: [{ ...ENTRY, state }],
      };
      expect(parseReadingDataDocument(serializeReadingDataDocument(document))).toEqual(document);
    }
  });

  test('rejects damaged JSON, unknown versions and fields', () => {
    expect(() => parseReadingDataDocument('{')).toThrow('valid JSON');
    expect(() => readingDataDocumentSchema.parse({ ...DOCUMENT, version: 2 })).toThrow();
    expect(() => readingDataDocumentSchema.parse({ ...DOCUMENT, surprise: true })).toThrow();
    expect(() =>
      readingDataDocumentSchema.parse({
        ...DOCUMENT,
        entries: [{ ...ENTRY, identity: { ...ENTRY.identity, localEntryId: 'entry-1' } }],
      }),
    ).toThrow();
  });

  test('rejects duplicate entry identities and portable scopes', () => {
    expect(() => readingDataDocumentSchema.parse({ ...DOCUMENT, entries: [ENTRY, ENTRY] })).toThrow(
      'duplicate entry identity',
    );
    expect(() =>
      readingDataDocumentSchema.parse({
        ...DOCUMENT,
        scopePositions: [
          { scope: { kind: 'folder', folderPath: ['Tech'] }, anchorIdentity: null },
          { scope: { kind: 'folder', folderPath: ['Tech'] }, anchorIdentity: ENTRY.identity },
        ],
      }),
    ).toThrow('duplicate scope');
  });

  test('rejects state semantic conflicts, invalid time and progress values', () => {
    const invalidStates = [
      { ...ENTRY.state, isRead: false },
      { ...ENTRY.state, readAtMs: -1 },
      { ...ENTRY.state, isStarred: true },
      {
        ...ENTRY.state,
        savedForLaterAtMs: 19,
      },
      { ...ENTRY.state, isArchived: true, archivedAtMs: null },
    ];
    for (const state of invalidStates) {
      expect(() => readingDataDocumentSchema.parse({ ...DOCUMENT, entries: [{ ...ENTRY, state }] })).toThrow();
    }
    for (const articleProgress of [-0.1, 1.1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() =>
        readingDataDocumentSchema.parse({ ...DOCUMENT, entries: [{ ...ENTRY, articleProgress }] }),
      ).toThrow();
    }
    for (const exportedAtMs of [Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => readingDataDocumentSchema.parse({ ...DOCUMENT, exportedAtMs })).toThrow();
    }
  });

  test('serializes deterministic array order, field order and trailing newline', () => {
    const second = {
      ...ENTRY,
      identity: { feedUrl: 'https://another.example/feed', sourceKey: 'z' },
      articleProgress: null,
    };
    const first = serializeReadingDataDocument({
      ...DOCUMENT,
      entries: [ENTRY, second],
      scopePositions: [...DOCUMENT.scopePositions].reverse(),
    });
    const secondSerialization = serializeReadingDataDocument({
      ...DOCUMENT,
      entries: [second, ENTRY],
      scopePositions: DOCUMENT.scopePositions,
    });

    expect(first).toBe(secondSerialization);
    expect(first.endsWith('\n')).toBe(true);
    expect(first.indexOf('"format"')).toBeLessThan(first.indexOf('"version"'));
    expect(first.indexOf('https://another.example/feed')).toBeLessThan(first.indexOf('https://example.com/feed.xml'));
  });

  test('canonicalizes portable identity and all scope variants without local ids', () => {
    expect(canonicalizeReadingDataEntryIdentity(ENTRY.identity)).toBe(
      '["https://example.com/feed.xml","source:entry-1"]',
    );
    expect(canonicalizeReadingDataScope({ kind: 'inbox' })).toBe('["inbox"]');
    expect(canonicalizeReadingDataScope({ kind: 'feed', feedUrl: ENTRY.identity.feedUrl })).toBe(
      '["feed","https://example.com/feed.xml"]',
    );
    expect(canonicalizeReadingDataScope({ kind: 'folder', folderPath: ['Tech', 'News'] })).toBe(
      '["folder",["Tech","News"]]',
    );
  });
});
