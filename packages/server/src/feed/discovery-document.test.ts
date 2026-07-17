import { describe, expect, test } from 'bun:test';

import { discoverFeedDocument } from './discovery-document';

describe('discoverFeedDocument', () => {
  test.each([
    [
      'rss',
      'application/rss+xml',
      '<rss version="2.0"><channel><title>Direct RSS</title><description>RSS fixture</description></channel></rss>',
    ],
    [
      'atom',
      'application/atom+xml',
      '<feed xmlns="http://www.w3.org/2005/Atom"><title>Direct Atom</title><id>urn:direct</id><updated>2026-07-17T00:00:00Z</updated></feed>',
    ],
    [
      'json-feed',
      'application/feed+json',
      JSON.stringify({ version: 'https://jsonfeed.org/version/1.1', title: 'Direct JSON Feed', items: [] }),
    ],
  ] as const)('recognizes a direct %s document as one self candidate', (format, contentType, body) => {
    expect(
      discoverFeedDocument({
        body,
        contentType,
        finalUrl: 'https://example.com/direct?b=2&a=1#fragment',
      }),
    ).toEqual([
      {
        url: 'https://example.com/direct?a=1&b=2',
        title: format === 'rss' ? 'Direct RSS' : format === 'atom' ? 'Direct Atom' : 'Direct JSON Feed',
        format,
      },
    ]);
  });

  test('recognizes a direct Feed before applying the HTML MIME boundary', () => {
    expect(
      discoverFeedDocument({
        body: '<rss version="2.0"><channel><title>Mislabeled RSS</title><description>Fixture</description></channel></rss>',
        contentType: 'text/plain; charset=utf-8',
        finalUrl: 'https://example.com/feed.xml',
      }),
    ).toEqual([
      {
        url: 'https://example.com/feed.xml',
        title: 'Mislabeled RSS',
        format: 'rss',
      },
    ]);
  });

  test('parses tolerant alternate links, resolves relative URLs, and deduplicates in first-seen order', () => {
    const result = discoverFeedDocument({
      finalUrl: 'https://example.com/articles/current',
      contentType: ' Text/HTML ; charset=UTF-8 ',
      body: `<!doctype html>
        <html><head>
          <!-- <link rel="alternate" type="application/rss+xml" href="/comment.xml"> -->
          <script>const ignored = '<link rel="alternate" type="application/rss+xml" href="/script.xml">';</script>
          <link REL="stylesheet ALTERNATE" TYPE=" Application/RSS+XML ; charset=utf-8 " href="/rss.xml?b=2&amp;a=1#top" title=" Main RSS ">
          <link rel="ALTERNATE" type="application/atom+xml" href="https://feeds.example.com/atom.xml" title="">
          <link rel="alternate next" type="application/feed+json; charset=utf-8" href="../feed.json" title="JSON updates">
          <link rel="alternate" type="application/rss+xml" href="https://example.com/rss.xml?a=1&amp;b=2" title="Duplicate title">
          <link rel="alternate" type="application/json" href="/unsupported.json">
        </head><body></body></html>`,
    });

    expect(result).toEqual([
      {
        url: 'https://example.com/rss.xml?a=1&b=2',
        title: 'Main RSS',
        format: 'rss',
      },
      {
        url: 'https://feeds.example.com/atom.xml',
        title: null,
        format: 'atom',
      },
      {
        url: 'https://example.com/feed.json',
        title: 'JSON updates',
        format: 'json-feed',
      },
    ]);
  });

  test('reports HTML without supported alternate declarations as no candidates', () => {
    expect(() =>
      discoverFeedDocument({
        body: '<html><head><link rel="stylesheet" href="/style.css"></head></html>',
        contentType: 'text/html',
        finalUrl: 'https://example.com/',
      }),
    ).toThrow(
      expect.objectContaining({
        code: 'FEED_DISCOVERY_NO_CANDIDATES',
      }),
    );
  });

  test('fails the whole discovery when a supported declaration has an invalid href', () => {
    expect(() =>
      discoverFeedDocument({
        body: '<html><head><link rel="alternate" type="application/rss+xml" href="file:///private/feed.xml"></head></html>',
        contentType: 'text/html',
        finalUrl: 'https://example.com/',
      }),
    ).toThrow(
      expect.objectContaining({
        code: 'FEED_DISCOVERY_INVALID_CANDIDATE',
      }),
    );
  });

  test.each([
    '<link rel="alternate" type="application/rss+xml">',
    '<link rel="alternate" type="application/atom+xml" href="   ">',
    '<link rel="alternate" type="application/feed+json" href="https://reader:secret@example.com/feed.json">',
  ])('fails the whole discovery for a missing, blank, or credentialed supported candidate', (link) => {
    expect(() =>
      discoverFeedDocument({
        body: `<html><head>${link}</head></html>`,
        contentType: 'text/html',
        finalUrl: 'https://example.com/',
      }),
    ).toThrow(
      expect.objectContaining({
        code: 'FEED_DISCOVERY_INVALID_CANDIDATE',
      }),
    );
  });

  test('rejects non-feed documents that are not served as HTML', () => {
    expect(() =>
      discoverFeedDocument({
        body: '<html><head><link rel="alternate" type="application/rss+xml" href="/feed.xml"></head></html>',
        contentType: 'text/plain',
        finalUrl: 'https://example.com/',
      }),
    ).toThrow(
      expect.objectContaining({
        code: 'FEED_DISCOVERY_UNSUPPORTED_DOCUMENT',
      }),
    );
  });
});
