import { createHash } from 'node:crypto';

import type { FeedFormat } from '@agent-collab/contracts';
import { parseFeed } from 'feedsmith';

export type NormalizedFeedEntry = {
  sourceKey: string;
  url: string | null;
  title: string;
  author: string | null;
  summary: string | null;
  contentHtml: string | null;
  contentText: string | null;
  publishedAtMs: number | null;
  updatedAtMs: number | null;
};

export type NormalizedFeedDocument = {
  feed: {
    siteUrl: string | null;
    title: string;
    description: string | null;
    format: FeedFormat;
  };
  entries: NormalizedFeedEntry[];
};

export class FeedDocumentError extends Error {
  constructor(
    readonly code: 'FEED_FORMAT_UNSUPPORTED' | 'FEED_PARSE_FAILED',
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'FeedDocumentError';
  }
}

export function parseFeedDocument(source: string, sourceUrl: string): NormalizedFeedDocument {
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(source)) {
    throw new FeedDocumentError('FEED_PARSE_FAILED', 'XML DOCTYPE and DTD declarations are not allowed');
  }

  const detectedFormat = detectSupportedFormat(source);
  if (detectedFormat === null) {
    throw new FeedDocumentError('FEED_FORMAT_UNSUPPORTED', 'The response is not a supported RSS, Atom, or JSON Feed');
  }

  try {
    const parsed = parseFeed(source);
    if (parsed.format === 'rdf' || toFeedFormat(parsed.format) !== detectedFormat) {
      throw new FeedDocumentError('FEED_FORMAT_UNSUPPORTED', `Unsupported feed format: ${parsed.format}`);
    }

    switch (parsed.format) {
      case 'rss':
        return normalizeRss(parsed.feed, sourceUrl);
      case 'atom':
        return normalizeAtom(parsed.feed, sourceUrl);
      case 'json':
        return normalizeJsonFeed(parsed.feed, sourceUrl);
    }
  } catch (error) {
    if (error instanceof FeedDocumentError) {
      throw error;
    }
    throw new FeedDocumentError(
      'FEED_PARSE_FAILED',
      error instanceof Error ? `Failed to parse feed: ${error.message}` : 'Failed to parse feed',
      { cause: error },
    );
  }
}

function detectSupportedFormat(source: string): FeedFormat | null {
  const trimmed = source.trimStart();
  if (/^(?:<\?xml[^>]*>\s*)?<rss(?:\s|>)/i.test(trimmed)) {
    return 'rss';
  }
  if (/^(?:<\?xml[^>]*>\s*)?<feed(?:\s|>)/i.test(trimmed)) {
    return 'atom';
  }

  try {
    const candidate: unknown = JSON.parse(source);
    if (
      typeof candidate === 'object' &&
      candidate !== null &&
      'version' in candidate &&
      (candidate.version === 'https://jsonfeed.org/version/1' ||
        candidate.version === 'https://jsonfeed.org/version/1.1')
    ) {
      return 'json-feed';
    }
  } catch {
    return null;
  }
  return null;
}

function toFeedFormat(format: 'rss' | 'atom' | 'json'): FeedFormat {
  return format === 'json' ? 'json-feed' : format;
}

function normalizeRss(
  feed: Extract<ReturnType<typeof parseFeed>, { format: 'rss' }>['feed'],
  sourceUrl: string,
): NormalizedFeedDocument {
  const title = requireText(feed.title, 'RSS feed title');
  const entries = (feed.items ?? []).map((item) => {
    const entryTitle = requireText(item.title, 'RSS entry title');
    const url = normalizeOptionalUrl(item.link, sourceUrl);
    const publishedAtMs = parseOptionalDate(item.pubDate, 'RSS pubDate');
    const contentHtml = optionalText(item.content?.encoded);
    const summary = optionalText(item.description);
    return normalizedEntry({
      sourceId: item.guid?.value,
      url,
      title: entryTitle,
      author: personName(item.authors?.[0]),
      summary,
      contentHtml,
      contentText: contentHtml === null ? summary : null,
      publishedAtMs,
      updatedAtMs: null,
    });
  });

  return {
    feed: {
      siteUrl: normalizeOptionalUrl(feed.link, sourceUrl),
      title,
      description: optionalText(feed.description),
      format: 'rss',
    },
    entries: deduplicateEntries(entries),
  };
}

function normalizeAtom(
  feed: Extract<ReturnType<typeof parseFeed>, { format: 'atom' }>['feed'],
  sourceUrl: string,
): NormalizedFeedDocument {
  const title = requireText(feed.title, 'Atom feed title');
  const entries = (feed.entries ?? []).map((entry) => {
    const entryTitle = requireText(entry.title, 'Atom entry title');
    const url = normalizeOptionalUrl(findAlternateLink(entry.links), sourceUrl);
    const contentHtml = optionalText(entry.content);
    return normalizedEntry({
      sourceId: entry.id,
      url,
      title: entryTitle,
      author: optionalText(entry.authors?.[0]?.name),
      summary: optionalText(entry.summary),
      contentHtml,
      contentText: null,
      publishedAtMs: parseOptionalDate(entry.published, 'Atom published date'),
      updatedAtMs: parseOptionalDate(entry.updated, 'Atom updated date'),
    });
  });

  return {
    feed: {
      siteUrl: normalizeOptionalUrl(findAlternateLink(feed.links), sourceUrl),
      title,
      description: optionalText(feed.subtitle),
      format: 'atom',
    },
    entries: deduplicateEntries(entries),
  };
}

function normalizeJsonFeed(
  feed: Extract<ReturnType<typeof parseFeed>, { format: 'json' }>['feed'],
  sourceUrl: string,
): NormalizedFeedDocument {
  const title = requireText(feed.title, 'JSON Feed title');
  const entries = (feed.items ?? []).map((item) => {
    const entryTitle = requireText(item.title, 'JSON Feed entry title');
    const contentHtml = optionalText(item.content_html);
    const contentText = optionalText(item.content_text);
    return normalizedEntry({
      sourceId: item.id,
      url: normalizeOptionalUrl(item.url, sourceUrl),
      title: entryTitle,
      author: optionalText(item.authors?.[0]?.name),
      summary: optionalText(item.summary),
      contentHtml,
      contentText,
      publishedAtMs: parseOptionalDate(item.date_published, 'JSON Feed published date'),
      updatedAtMs: parseOptionalDate(item.date_modified, 'JSON Feed modified date'),
    });
  });

  return {
    feed: {
      siteUrl: normalizeOptionalUrl(feed.home_page_url, sourceUrl),
      title,
      description: optionalText(feed.description),
      format: 'json-feed',
    },
    entries: deduplicateEntries(entries),
  };
}

type EntryParts = Omit<NormalizedFeedEntry, 'sourceKey'> & { sourceId?: string };

function normalizedEntry(parts: EntryParts): NormalizedFeedEntry {
  const { sourceId: rawSourceId, ...entry } = parts;
  const sourceId = optionalText(rawSourceId);
  let sourceKey: string;
  if (sourceId !== null) {
    sourceKey = `source:${sourceId}`;
  } else if (entry.url !== null) {
    sourceKey = `url:${entry.url}`;
  } else {
    const identityContent = normalizeIdentityContent(entry.contentText ?? entry.contentHtml ?? entry.summary);
    if (identityContent.length === 0 && entry.publishedAtMs === null) {
      throw new FeedDocumentError('FEED_PARSE_FAILED', `Entry has no stable identity: ${entry.title}`);
    }
    const digest = createHash('sha256')
      .update(JSON.stringify([entry.title, entry.publishedAtMs, identityContent]))
      .digest('hex');
    sourceKey = `hash:${digest}`;
  }

  return { ...entry, sourceKey };
}

function deduplicateEntries(entries: NormalizedFeedEntry[]): NormalizedFeedEntry[] {
  return [...new Map(entries.map((entry) => [entry.sourceKey, entry])).values()];
}

function findAlternateLink(links: ReadonlyArray<{ href?: string; rel?: string }> | undefined): string | undefined {
  return links?.find((link) => link.rel === undefined || link.rel === 'alternate')?.href;
}

function personName(person: string | { name?: string; email?: string } | undefined): string | null {
  if (typeof person === 'string') {
    return optionalText(person);
  }
  return optionalText(person?.name ?? person?.email);
}

function optionalText(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed.length === 0 ? null : trimmed;
}

function requireText(value: string | undefined, field: string): string {
  const text = optionalText(value);
  if (text === null) {
    throw new FeedDocumentError('FEED_PARSE_FAILED', `Missing required ${field}`);
  }
  return text;
}

function parseOptionalDate(value: string | undefined, field: string): number | null {
  const text = optionalText(value);
  if (text === null) {
    return null;
  }
  const timestamp = Date.parse(text);
  if (!Number.isFinite(timestamp)) {
    throw new FeedDocumentError('FEED_PARSE_FAILED', `Invalid ${field}: ${text}`);
  }
  return timestamp;
}

function normalizeOptionalUrl(value: string | undefined, baseUrl: string): string | null {
  const text = optionalText(value);
  if (text === null) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(text, baseUrl);
  } catch (error) {
    throw new FeedDocumentError('FEED_PARSE_FAILED', `Invalid feed URL field: ${text}`, { cause: error });
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new FeedDocumentError('FEED_PARSE_FAILED', `Unsupported feed URL protocol: ${url.protocol}`);
  }
  url.hash = '';
  url.searchParams.sort();
  return url.toString();
}

function normalizeIdentityContent(value: string | null): string {
  return value?.replace(/\s+/g, ' ').trim() ?? '';
}
