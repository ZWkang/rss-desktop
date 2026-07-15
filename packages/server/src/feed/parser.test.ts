import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, test } from 'bun:test';

import { FeedDocumentError, parseFeedDocument } from './parser';

const fixture = (name: string): string => readFileSync(join(import.meta.dirname, 'fixtures', name), 'utf8');

describe('parseFeedDocument', () => {
  test.each([
    ['rss.xml', 'rss', 'RSS Example', 'RSS Entry', 'source:rss-entry-1'],
    ['atom.xml', 'atom', 'Atom Example', 'Atom Entry', 'source:tag:example.com,2025:atom-entry-1'],
    ['json-feed.json', 'json-feed', 'JSON Feed Example', 'JSON Entry', 'source:json-entry-1'],
  ] as const)('normalizes %s into the shared feed model', (name, format, feedTitle, entryTitle, sourceKey) => {
    const parsed = parseFeedDocument(fixture(name), 'https://example.com/feed');

    expect(parsed.feed).toMatchObject({
      format,
      title: feedTitle,
      siteUrl: 'https://example.com/',
    });
    expect(parsed.entries).toHaveLength(1);
    expect(parsed.entries[0]).toMatchObject({
      title: entryTitle,
      sourceKey,
      url: expect.stringContaining('https://example.com/'),
    });
    expect(parsed.entries[0]?.publishedAtMs).toBe(1_752_566_400_000);
  });

  test('derives a stable identity without inventing a published date', () => {
    const source = `
      <rss version="2.0"><channel><title>Fallback</title><link>https://example.com/</link>
        <description>Fallback identity</description>
        <item><title>Fallback Entry</title><link>/fallback-entry?b=2&amp;a=1#fragment</link><description>Body</description></item>
      </channel></rss>
    `;

    const first = parseFeedDocument(source, 'https://example.com/feed.xml');
    const second = parseFeedDocument(source, 'https://example.com/feed.xml');

    expect(first.entries[0]?.sourceKey).toBe('url:https://example.com/fallback-entry?a=1&b=2');
    expect(second.entries[0]?.sourceKey).toBe(first.entries[0]?.sourceKey);
    expect(first.entries[0]?.publishedAtMs).toBeNull();
  });

  test('rejects DTD input before XML parsing', () => {
    expect(() =>
      parseFeedDocument(
        '<!DOCTYPE rss [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><rss version="2.0"><channel><title>&xxe;</title></channel></rss>',
        'https://example.com/feed.xml',
      ),
    ).toThrow(new FeedDocumentError('FEED_PARSE_FAILED', 'XML DOCTYPE and DTD declarations are not allowed'));
  });

  test('distinguishes unsupported content from a recognized but invalid feed', () => {
    expect(() => parseFeedDocument('<html><body>Not a feed</body></html>', 'https://example.com/')).toThrow(
      expect.objectContaining({ code: 'FEED_FORMAT_UNSUPPORTED' }),
    );
    expect(() =>
      parseFeedDocument(
        '<rss version="2.0"><channel><description>Missing title</description></channel></rss>',
        'https://example.com/',
      ),
    ).toThrow(expect.objectContaining({ code: 'FEED_PARSE_FAILED' }));
  });
});
