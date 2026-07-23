import { parseFragment } from 'parse5';

import type { Entry } from '@agent-collab/contracts';

export type EntrySearchDocument = {
  entryId: string;
  titleText: string;
  authorText: string;
  feedTitleText: string;
  summaryText: string;
  contentText: string;
  htmlText: string;
};

type SearchNode = {
  nodeName: string;
  value?: string;
  childNodes?: SearchNode[];
};

const NON_CONTENT_ELEMENTS = new Set(['script', 'style', 'template', 'noscript']);

export function normalizeSearchText(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
}

export function buildEntrySearchDocument(entry: Entry, feedTitle: string): EntrySearchDocument {
  return {
    entryId: entry.id,
    titleText: normalizeSearchText(entry.title),
    authorText: normalizeSearchText(entry.author ?? ''),
    feedTitleText: normalizeSearchText(feedTitle),
    summaryText: normalizeSearchText(entry.summary ?? ''),
    contentText: normalizeSearchText(entry.contentText ?? ''),
    htmlText: normalizeSearchText(extractSafeHtmlText(entry.contentHtml ?? '')),
  };
}

export function extractSafeHtmlText(html: string): string {
  const fragment = parseFragment(html) as unknown as SearchNode;
  const text: string[] = [];
  collectText(fragment, text);
  return text.join(' ');
}

function collectText(node: SearchNode, text: string[]): void {
  if (NON_CONTENT_ELEMENTS.has(node.nodeName)) return;
  if (node.nodeName === '#text' && node.value !== undefined) text.push(node.value);
  for (const child of node.childNodes ?? []) collectText(child, text);
}
