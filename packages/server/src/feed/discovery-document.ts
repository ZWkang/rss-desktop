import type { FeedDiscoveryCandidate, FeedDiscoveryErrorCode, FeedFormat } from '@agent-collab/contracts';
import { parse, type DefaultTreeAdapterMap } from 'parse5';

import { FeedFetchError, normalizeFeedUrl } from './fetcher';
import { FeedDocumentError, parseFeedDocument } from './parser';

export type DiscoverFeedDocumentInput = {
  body: string;
  finalUrl: string;
  contentType: string | null;
};

export class FeedDiscoveryDocumentError extends Error {
  constructor(
    readonly code: FeedDiscoveryErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'FeedDiscoveryDocumentError';
  }
}

const feedFormatByMimeType = new Map<string, FeedFormat>([
  ['application/rss+xml', 'rss'],
  ['application/atom+xml', 'atom'],
  ['application/feed+json', 'json-feed'],
]);

const htmlMimeTypes = new Set(['text/html', 'application/xhtml+xml']);

export function discoverFeedDocument(input: DiscoverFeedDocumentInput): FeedDiscoveryCandidate[] {
  try {
    const document = parseFeedDocument(input.body, input.finalUrl);
    return [
      {
        url: normalizeCandidateUrl(input.finalUrl),
        title: document.feed.title,
        format: document.feed.format,
      },
    ];
  } catch (error) {
    if (!(error instanceof FeedDocumentError)) throw error;
  }

  if (!htmlMimeTypes.has(normalizeMimeType(input.contentType))) {
    throw new FeedDiscoveryDocumentError(
      'FEED_DISCOVERY_UNSUPPORTED_DOCUMENT',
      'The response is neither a supported Feed nor an HTML document',
    );
  }

  const document = parse(input.body);
  const candidates: FeedDiscoveryCandidate[] = [];
  const knownUrls = new Set<string>();
  visitElements(document, (element) => {
    if (element.tagName.toLowerCase() !== 'link') return;

    const rel = attribute(element, 'rel');
    if (rel === null || !asciiTokens(rel).includes('alternate')) return;
    const format = feedFormatByMimeType.get(normalizeMimeType(attribute(element, 'type')));
    if (format === undefined) return;

    const href = attribute(element, 'href');
    if (href === null || href.trim().length === 0) {
      throw new FeedDiscoveryDocumentError(
        'FEED_DISCOVERY_INVALID_CANDIDATE',
        'A supported Feed declaration has no candidate URL',
      );
    }

    let resolvedUrl: string;
    try {
      resolvedUrl = new URL(href, input.finalUrl).toString();
    } catch (error) {
      throw new FeedDiscoveryDocumentError(
        'FEED_DISCOVERY_INVALID_CANDIDATE',
        'A supported Feed declaration has an invalid candidate URL',
        { cause: error },
      );
    }
    const url = normalizeCandidateUrl(resolvedUrl);
    if (knownUrls.has(url)) return;
    knownUrls.add(url);

    const title = attribute(element, 'title')?.trim() ?? '';
    candidates.push({ url, title: title.length === 0 ? null : title, format });
  });

  if (candidates.length === 0) {
    throw new FeedDiscoveryDocumentError(
      'FEED_DISCOVERY_NO_CANDIDATES',
      'The HTML page does not declare a supported RSS, Atom, or JSON Feed',
    );
  }
  return candidates;
}

function visitElements(
  node: DefaultTreeAdapterMap['node'],
  visitor: (element: DefaultTreeAdapterMap['element']) => void,
): void {
  if ('tagName' in node) visitor(node);
  if ('childNodes' in node) {
    for (const child of node.childNodes) visitElements(child, visitor);
  }
}

function attribute(element: DefaultTreeAdapterMap['element'], name: string): string | null {
  return element.attrs.find((attribute) => attribute.name.toLowerCase() === name)?.value ?? null;
}

function asciiTokens(value: string): string[] {
  return value
    .trim()
    .toLowerCase()
    .split(/[\t\n\f\r ]+/)
    .filter((token) => token.length > 0);
}

function normalizeMimeType(value: string | null): string {
  return value?.split(';', 1)[0]?.trim().toLowerCase() ?? '';
}

function normalizeCandidateUrl(value: string): string {
  try {
    return normalizeFeedUrl(value);
  } catch (error) {
    if (!(error instanceof FeedFetchError)) throw error;
    throw new FeedDiscoveryDocumentError(
      'FEED_DISCOVERY_INVALID_CANDIDATE',
      'A supported Feed declaration has an invalid candidate URL',
      { cause: error },
    );
  }
}
