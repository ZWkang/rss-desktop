import DOMPurify from 'dompurify';

import { createMediaProtocolUrl } from '@/media/protocol';

export type ImageLoadingMode = 'automatic' | 'on-demand' | 'blocked';

export type SanitizeEntryContentOptions = {
  html: string;
  baseUrl: string | null;
  imageMode: ImageLoadingMode;
};

export type SanitizedEntryContent = {
  html: string;
  firstImageUrl: string | null;
};

const ALLOWED_TAGS = [
  'a',
  'b',
  'blockquote',
  'br',
  'code',
  'del',
  'em',
  'figcaption',
  'figure',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'i',
  'img',
  'li',
  'ol',
  'p',
  'pre',
  's',
  'strong',
  'sub',
  'sup',
  'table',
  'tbody',
  'td',
  'th',
  'thead',
  'tr',
  'u',
  'ul',
];

const ALLOWED_ATTR = ['alt', 'colspan', 'height', 'href', 'rowspan', 'src', 'title', 'width'];

const SUMMARY_BLOCK_TAGS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'dd',
  'div',
  'dl',
  'dt',
  'figcaption',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hgroup',
  'hr',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'ul',
]);
const SUMMARY_IGNORED_TAGS = new Set(['noscript', 'script', 'style', 'template']);
const SUMMARY_TAG_PATTERN = /<\s*\/?\s*([a-z][a-z0-9:-]*)\b[^>]*>/giu;

export function summaryToPlainText(value: string | null): string | null {
  if (value === null || value.length === 0) return null;

  if (!containsStandardSummaryMarkup(value)) return normalizeSummaryText(decodeSummaryEntities(value));

  const sourceDocument = new DOMParser().parseFromString(value, 'text/html');
  // Fragment parsing preserves <noscript> as a node instead of promoting its fallback text into the body.
  const range = sourceDocument.createRange();
  range.selectNodeContents(sourceDocument.body);
  const sourceFragment = range.createContextualFragment(value);
  const fragments: string[] = [];
  appendSummaryText(sourceFragment, fragments);
  return normalizeSummaryText(fragments.join(''));
}

function containsStandardSummaryMarkup(value: string): boolean {
  for (const match of value.matchAll(SUMMARY_TAG_PATTERN)) {
    const localName = match[1]?.toLowerCase();
    if (localName === undefined) continue;
    if (localName === 'svg') return true;
    if (localName.includes('-') || localName.includes(':')) continue;
    if (!(document.createElement(localName) instanceof HTMLUnknownElement)) return true;
  }
  return false;
}

function decodeSummaryEntities(value: string): string {
  const textarea = document.createElement('textarea');
  textarea.innerHTML = value;
  return textarea.value;
}

function normalizeSummaryText(value: string): string | null {
  const summary = value.replace(/\s+/gu, ' ').trim();
  return summary.length === 0 ? null : summary;
}

function appendSummaryText(node: Node, fragments: string[]): void {
  if (node.nodeType === Node.TEXT_NODE) {
    fragments.push(node.nodeValue ?? '');
    return;
  }

  if (node instanceof Element) {
    const localName = node.localName.toLowerCase();
    if (SUMMARY_IGNORED_TAGS.has(localName)) return;
    if (localName === 'br') {
      fragments.push(' ');
      return;
    }

    const isBlock = SUMMARY_BLOCK_TAGS.has(localName);
    if (isBlock) fragments.push(' ');
    for (const child of node.childNodes) appendSummaryText(child, fragments);
    if (isBlock) fragments.push(' ');
    return;
  }

  for (const child of node.childNodes) appendSummaryText(child, fragments);
}

export function sanitizeEntryContent(options: SanitizeEntryContentOptions): SanitizedEntryContent {
  const sourceDocument = new DOMParser().parseFromString(options.html, 'text/html');
  for (const anchor of sourceDocument.querySelectorAll('a[href]')) {
    const href = normalizeRemoteUrl(anchor.getAttribute('href'), options.baseUrl);
    if (href === null) anchor.removeAttribute('href');
    else anchor.setAttribute('href', href);
  }
  for (const image of sourceDocument.querySelectorAll('img[src]')) {
    const src = normalizeRemoteUrl(image.getAttribute('src'), options.baseUrl);
    if (src === null) image.removeAttribute('src');
    else image.setAttribute('src', src);
  }

  const sanitized = DOMPurify.sanitize(sourceDocument.body.innerHTML, {
    ALLOWED_ATTR,
    ALLOWED_TAGS,
    FORBID_ATTR: ['class', 'id', 'style'],
    FORBID_TAGS: ['embed', 'form', 'iframe', 'math', 'object', 'script', 'style', 'svg'],
  });
  const container = document.createElement('div');
  container.innerHTML = sanitized;

  for (const anchor of container.querySelectorAll('a[href]')) {
    const href = normalizeRemoteUrl(anchor.getAttribute('href'), null);
    if (href === null) {
      anchor.removeAttribute('href');
    } else {
      anchor.setAttribute('href', href);
      anchor.setAttribute('rel', 'noopener noreferrer');
    }
  }

  let firstImageUrl: string | null = null;
  for (const image of container.querySelectorAll('img')) {
    const sourceUrl = normalizeRemoteUrl(image.getAttribute('src'), null);
    if (sourceUrl === null) {
      image.remove();
      continue;
    }
    firstImageUrl ??= sourceUrl;
    const alt = image.getAttribute('alt')?.trim() || '远程图片';

    if (options.imageMode === 'automatic') {
      image.setAttribute('src', createMediaProtocolUrl(sourceUrl));
      image.setAttribute('loading', 'lazy');
      image.setAttribute('referrerpolicy', 'no-referrer');
      continue;
    }

    if (options.imageMode === 'on-demand') {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.loadImage = sourceUrl;
      button.dataset.imageAlt = alt;
      button.textContent = `加载图片：${alt}`;
      image.replaceWith(button);
      continue;
    }

    const blocked = document.createElement('span');
    blocked.dataset.blockedImage = '';
    blocked.textContent = `已阻止图片：${alt}`;
    image.replaceWith(blocked);
  }

  return { html: container.innerHTML, firstImageUrl };
}

function normalizeRemoteUrl(value: string | null, baseUrl: string | null): string | null {
  if (value === null || value.trim().length === 0) return null;
  try {
    const url = baseUrl === null ? new URL(value) : new URL(value, baseUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username.length > 0 || url.password.length > 0) return null;
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}
