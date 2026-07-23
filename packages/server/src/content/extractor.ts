import { createHash } from 'node:crypto';

import { Readability } from '@mozilla/readability';
import createDOMPurify from 'dompurify';
import { JSDOM } from 'jsdom';

import { ContentOperationError } from './errors';

export const CONTENT_EXTRACTOR_VERSION = 'readability-v1';

const ALLOWED_TAGS = [
  'article',
  'section',
  'header',
  'footer',
  'main',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'br',
  'hr',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'code',
  'figure',
  'figcaption',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'a',
  'img',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'del',
  'ins',
  'small',
  'sub',
  'sup',
  'mark',
  'abbr',
  'time',
  'address',
] as const;

const ALLOWED_ATTRIBUTES = [
  'href',
  'src',
  'alt',
  'title',
  'width',
  'height',
  'colspan',
  'rowspan',
  'datetime',
] as const;

const URL_ATTRIBUTES = ['href', 'src'] as const;

export type ExtractArticleContentInput = {
  body: Uint8Array;
  finalUrl: string;
  contentType: string;
};

export type ExtractedArticleContent = {
  title: string | null;
  byline: string | null;
  excerpt: string | null;
  contentHtml: string;
  contentText: string;
  contentHash: string;
};

export function extractArticleContent(input: ExtractArticleContentInput): ExtractedArticleContent {
  let sourceDom: JSDOM | undefined;
  let sanitizerDom: JSDOM | undefined;
  try {
    sourceDom = new JSDOM(input.body, {
      url: input.finalUrl,
      contentType: input.contentType,
    });
    const article = new Readability(sourceDom.window.document).parse();
    const articleText = article?.textContent ?? '';
    const articleHtml = article?.content ?? '';
    if (normalizeText(articleText).length === 0 || articleHtml.length === 0) {
      throw new ContentOperationError('CONTENT_NO_ARTICLE', 'No readable article content was found');
    }

    sanitizerDom = new JSDOM('<!doctype html><html><body></body></html>', { url: input.finalUrl });
    const purifier = createDOMPurify(sanitizerDom.window);
    const sanitized = purifier.sanitize(articleHtml, {
      ALLOWED_TAGS: [...ALLOWED_TAGS],
      ALLOWED_ATTR: [...ALLOWED_ATTRIBUTES],
      FORBID_TAGS: ['script', 'style', 'template', 'noscript', 'form', 'iframe', 'object', 'embed', 'svg', 'math'],
      FORBID_ATTR: ['class', 'id', 'style'],
      ALLOW_DATA_ATTR: false,
      ALLOW_ARIA_ATTR: false,
    });
    sanitizerDom.window.document.body.innerHTML = sanitized;
    normalizeContentUrls(sanitizerDom.window.document.body, input.finalUrl);

    const contentHtml = normalizeHtml(sanitizerDom.window.document.body.innerHTML);
    const contentText = normalizeText(sanitizerDom.window.document.body.textContent ?? '');
    if (contentHtml.length === 0 || contentText.length === 0) {
      throw new ContentOperationError('CONTENT_NO_ARTICLE', 'No readable article content was found');
    }

    return {
      title: normalizeOptionalText(article?.title),
      byline: normalizeOptionalText(article?.byline),
      excerpt: normalizeOptionalText(article?.excerpt),
      contentHtml,
      contentText,
      contentHash: createHash('sha256').update(JSON.stringify({ contentHtml, contentText })).digest('hex'),
    };
  } catch (error) {
    if (error instanceof ContentOperationError) throw error;
    throw new ContentOperationError('CONTENT_PARSE_FAILED', 'Failed to parse and sanitize article content', null, {
      cause: error,
    });
  } finally {
    sanitizerDom?.window.close();
    sourceDom?.window.close();
  }
}

function normalizeContentUrls(root: HTMLElement, baseUrl: string): void {
  for (const element of root.querySelectorAll<HTMLElement>('[href], [src]')) {
    for (const attribute of URL_ATTRIBUTES) {
      if (!element.hasAttribute(attribute)) continue;
      const value = element.getAttribute(attribute);
      const normalized = value === null ? null : normalizeContentUrl(value, baseUrl);
      if (normalized === null) {
        element.removeAttribute(attribute);
      } else {
        element.setAttribute(attribute, normalized);
      }
    }
  }
}

function normalizeContentUrl(value: string, baseUrl: string): string | null {
  try {
    const url = new URL(value, baseUrl);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username.length > 0 || url.password.length > 0) {
      return null;
    }
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}

function normalizeHtml(value: string): string {
  return value.trim().replace(/>\s+</gu, '><');
}

function normalizeText(value: string): string {
  return value.normalize('NFKC').replace(/\s+/gu, ' ').trim();
}

function normalizeOptionalText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const normalized = normalizeText(value);
  return normalized.length === 0 ? null : normalized;
}
