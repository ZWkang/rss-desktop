import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { SaxesParser } from 'saxes';

import { OPML_MAX_DOCUMENT_BYTES, isOpmlDocumentWithinByteLimit, type FeedFormat } from '@agent-collab/contracts';

export { OPML_MAX_DOCUMENT_BYTES };

export type OpmlDocumentErrorCode = 'OPML_DOCUMENT_TOO_LARGE' | 'OPML_EXPORT_TOO_LARGE' | 'OPML_INVALID_DOCUMENT';

export class OpmlDocumentError extends Error {
  constructor(
    readonly code: OpmlDocumentErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'OpmlDocumentError';
  }
}

export type OpmlSubscription = {
  title: string | null;
  xmlUrl: string;
  htmlUrl: string | null;
  folderPath: string[];
};

export type OpmlDocument = {
  subscriptions: OpmlSubscription[];
  folderPaths: string[][];
};

export type OpmlExportFeed = {
  id: string;
  title: string;
  xmlUrl: string;
  siteUrl: string | null;
  format: FeedFormat;
  folderPath: string[];
};

const ATTRIBUTE_PREFIX = '@_';
const PREDEFINED_XML_ENTITIES = new Set(['amp', 'lt', 'gt', 'quot', 'apos']);
const XML_LITERAL_SECTION_PATTERN = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>/g;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: ATTRIBUTE_PREFIX,
  allowBooleanAttributes: false,
  parseTagValue: false,
  parseAttributeValue: false,
  processEntities: true,
  // Strict pre-validation rejects non-XML named entities before this parser;
  // enabling the decoder here is only used to materialize valid numeric refs.
  htmlEntities: true,
  trimValues: true,
  // Never resolve external/custom entities; unknown entities are left verbatim.
  ignoreDeclaration: true,
  ignorePiTags: true,
});

export function parseOpmlDocument(source: string): OpmlDocument {
  if (Buffer.byteLength(source, 'utf8') > OPML_MAX_DOCUMENT_BYTES) {
    throw new OpmlDocumentError('OPML_DOCUMENT_TOO_LARGE', `OPML document exceeds ${OPML_MAX_DOCUMENT_BYTES} bytes`);
  }

  if (findInvalidXml10CodePoint(source) !== null) {
    throw new OpmlDocumentError('OPML_INVALID_DOCUMENT', 'OPML contains a character forbidden by XML 1.0');
  }

  assertValidXmlReferences(source);

  const strictError = strictXmlError(source);
  if (strictError !== null) {
    throw new OpmlDocumentError('OPML_INVALID_DOCUMENT', `OPML is not well-formed XML: ${strictError.message}`, {
      cause: strictError,
    });
  }

  const validation = XMLValidator.validate(source, { allowBooleanAttributes: false });
  if (validation !== true) {
    throw new OpmlDocumentError('OPML_INVALID_DOCUMENT', `OPML is not well-formed XML: ${validation.err.msg}`);
  }

  let tree: unknown;
  try {
    tree = parser.parse(source);
  } catch (error) {
    throw new OpmlDocumentError('OPML_INVALID_DOCUMENT', 'OPML could not be parsed', { cause: error });
  }

  const opml = getChild(tree, 'opml');
  if (opml === undefined) {
    throw new OpmlDocumentError('OPML_INVALID_DOCUMENT', 'OPML root element is missing');
  }

  const body = getChild(opml, 'body');
  if (body === undefined) {
    throw new OpmlDocumentError('OPML_INVALID_DOCUMENT', 'OPML body element is missing');
  }

  const subscriptions: OpmlSubscription[] = [];
  const folderPaths: string[][] = [];
  collectOutlines(getOutlines(body), [], subscriptions, folderPaths, new Set());
  return { subscriptions, folderPaths };
}

export function referencedFolderPaths(subscriptions: readonly OpmlSubscription[]): string[][] {
  const seen = new Set<string>();
  const paths: string[][] = [];
  for (const subscription of subscriptions) {
    for (let depth = 1; depth <= subscription.folderPath.length; depth += 1) {
      const prefix = subscription.folderPath.slice(0, depth);
      const key = encodeFolderPath(prefix);
      if (!seen.has(key)) {
        seen.add(key);
        paths.push(prefix);
      }
    }
  }
  return paths;
}

export function encodeFolderPath(path: readonly string[]): string {
  return JSON.stringify(path);
}

export function serializeOpmlDocument(input: {
  feeds: readonly OpmlExportFeed[];
  folderPaths: readonly (readonly string[])[];
}): string {
  const root = buildFolderTree(input.feeds, input.folderPaths);
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    '  <head>',
    '    <title>Agent Collab Subscriptions</title>',
    '  </head>',
  ];
  const bodyLines = renderNode(root, 2);
  if (bodyLines.length === 0) {
    lines.push('  <body></body>');
  } else {
    lines.push('  <body>');
    lines.push(...bodyLines);
    lines.push('  </body>');
  }
  lines.push('</opml>');
  const document = `${lines.join('\n')}\n`;
  if (!isOpmlDocumentWithinByteLimit(document)) {
    throw new OpmlDocumentError(
      'OPML_EXPORT_TOO_LARGE',
      `Cannot export OPML because the document exceeds ${OPML_MAX_DOCUMENT_BYTES} bytes`,
    );
  }
  const strictError = strictXmlError(document);
  if (strictError !== null) {
    throw new Error('Cannot export OPML because stored subscription data is not valid XML 1.0.', {
      cause: strictError,
    });
  }
  return document;
}

type FolderNode = {
  name: string;
  children: Map<string, FolderNode>;
  feeds: OpmlExportFeed[];
};

function createFolderNode(name: string): FolderNode {
  return { name, children: new Map(), feeds: [] };
}

function buildFolderTree(feeds: readonly OpmlExportFeed[], folderPaths: readonly (readonly string[])[]): FolderNode {
  const root = createFolderNode('');
  for (const folderPath of folderPaths) {
    ensureFolderPath(root, folderPath);
  }
  for (const feed of feeds) {
    const node = ensureFolderPath(root, feed.folderPath);
    node.feeds.push(feed);
  }
  return root;
}

function ensureFolderPath(root: FolderNode, folderPath: readonly string[]): FolderNode {
  let node = root;
  for (const segment of folderPath) {
    let child = node.children.get(segment);
    if (child === undefined) {
      child = createFolderNode(segment);
      node.children.set(segment, child);
    }
    node = child;
  }
  return node;
}

function renderNode(node: FolderNode, indentDepth: number): string[] {
  const lines: string[] = [];
  const indent = '  '.repeat(indentDepth);

  const feeds = [...node.feeds].sort(
    (a, b) => compareStrings(a.title, b.title) || compareStrings(a.xmlUrl, b.xmlUrl) || compareStrings(a.id, b.id),
  );
  for (const feed of feeds) {
    const attributes = [
      `text="${escapeXml(feed.title)}"`,
      `title="${escapeXml(feed.title)}"`,
      `type="${escapeXml(feed.format)}"`,
      `xmlUrl="${escapeXml(feed.xmlUrl)}"`,
    ];
    if (feed.siteUrl !== null) {
      attributes.push(`htmlUrl="${escapeXml(feed.siteUrl)}"`);
    }
    lines.push(`${indent}<outline ${attributes.join(' ')} />`);
  }

  const childFolders = [...node.children.values()].sort((a, b) => compareStrings(a.name, b.name));
  for (const child of childFolders) {
    const nameAttr = escapeXml(child.name);
    const inner = renderNode(child, indentDepth + 1);
    if (inner.length === 0) {
      lines.push(`${indent}<outline text="${nameAttr}" title="${nameAttr}"></outline>`);
    } else {
      lines.push(`${indent}<outline text="${nameAttr}" title="${nameAttr}">`);
      lines.push(...inner);
      lines.push(`${indent}</outline>`);
    }
  }

  return lines;
}

function collectOutlines(
  outlines: unknown[],
  parentPath: string[],
  subscriptions: OpmlSubscription[],
  folderPaths: string[][],
  seenFolderPaths: Set<string>,
): void {
  for (const outline of outlines) {
    if (typeof outline !== 'object' || outline === null) {
      continue;
    }
    const rawXmlUrl = getAttribute(outline, 'xmlUrl');
    if (rawXmlUrl !== undefined) {
      subscriptions.push({
        title: cleanString(getAttribute(outline, 'text')) ?? cleanString(getAttribute(outline, 'title')),
        xmlUrl: cleanString(rawXmlUrl) ?? '',
        htmlUrl: cleanString(getAttribute(outline, 'htmlUrl')),
        folderPath: parentPath,
      });
      continue;
    }

    const name = cleanString(getAttribute(outline, 'text')) ?? cleanString(getAttribute(outline, 'title'));
    const childPath = name === null ? parentPath : [...parentPath, name];
    if (name !== null) {
      const key = encodeFolderPath(childPath);
      if (!seenFolderPaths.has(key)) {
        seenFolderPaths.add(key);
        folderPaths.push(childPath);
      }
    }
    collectOutlines(getOutlines(outline), childPath, subscriptions, folderPaths, seenFolderPaths);
  }
}

function getOutlines(container: unknown): unknown[] {
  if (typeof container !== 'object' || container === null) {
    return [];
  }
  const outline = (container as Record<string, unknown>).outline;
  if (outline === undefined) {
    return [];
  }
  return Array.isArray(outline) ? outline : [outline];
}

function getChild(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  return (value as Record<string, unknown>)[key];
}

function getAttribute(value: unknown, name: string): unknown {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const exact = record[`${ATTRIBUTE_PREFIX}${name}`];
  if (exact !== undefined) {
    return exact;
  }
  const lowerName = name.toLowerCase();
  for (const [key, attributeValue] of Object.entries(record)) {
    if (key.startsWith(ATTRIBUTE_PREFIX) && key.slice(ATTRIBUTE_PREFIX.length).toLowerCase() === lowerName) {
      return attributeValue;
    }
  }
  return undefined;
}

function cleanString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function compareStrings(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

function escapeXml(value: string): string {
  if (findInvalidXml10CodePoint(value) !== null) {
    throw new Error('Cannot export OPML because stored subscription data contains a character forbidden by XML 1.0.');
  }
  return value.replace(/[&<>"'\t\n\r]/g, (character) => {
    switch (character) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      case "'":
        return '&apos;';
      case '\t':
        return '&#x9;';
      case '\n':
        return '&#xA;';
      case '\r':
        return '&#xD;';
      default:
        return character;
    }
  });
}

function findInvalidXml10CodePoint(value: string): number | null {
  for (const character of value) {
    const codePoint = character.codePointAt(0);
    if (codePoint === undefined || !isXml10CodePoint(codePoint)) {
      return codePoint ?? -1;
    }
  }
  return null;
}

function isXml10CodePoint(codePoint: number): boolean {
  return (
    codePoint === 0x09 ||
    codePoint === 0x0a ||
    codePoint === 0x0d ||
    (codePoint >= 0x20 && codePoint <= 0xd7ff) ||
    (codePoint >= 0xe000 && codePoint <= 0xfffd) ||
    (codePoint >= 0x10000 && codePoint <= 0x10ffff)
  );
}

function assertValidXmlReferences(source: string): void {
  let cursor = 0;
  for (const literalSection of source.matchAll(XML_LITERAL_SECTION_PATTERN)) {
    const sectionStart = literalSection.index;
    assertValidXmlReferencesIn(source.slice(cursor, sectionStart));
    cursor = sectionStart + literalSection[0].length;
  }
  assertValidXmlReferencesIn(source.slice(cursor));
}

function assertValidXmlReferencesIn(source: string): void {
  let cursor = 0;
  while (cursor < source.length) {
    const ampersandIndex = source.indexOf('&', cursor);
    if (ampersandIndex === -1) return;

    const semicolonIndex = source.indexOf(';', ampersandIndex + 1);
    if (semicolonIndex === -1) throwInvalidXmlReference();

    const reference = source.slice(ampersandIndex + 1, semicolonIndex);
    if (PREDEFINED_XML_ENTITIES.has(reference)) {
      cursor = semicolonIndex + 1;
      continue;
    }

    const numericCodePoint = parseNumericXmlReference(reference);
    if (numericCodePoint === null || !isXml10CodePoint(numericCodePoint)) throwInvalidXmlReference();
    cursor = semicolonIndex + 1;
  }
}

function parseNumericXmlReference(reference: string): number | null {
  if (/^#x[0-9a-fA-F]+$/.test(reference)) return Number.parseInt(reference.slice(2), 16);
  if (/^#[0-9]+$/.test(reference)) return Number.parseInt(reference.slice(1), 10);
  return null;
}

function throwInvalidXmlReference(): never {
  throw new OpmlDocumentError('OPML_INVALID_DOCUMENT', 'OPML contains an invalid XML entity or character reference');
}

function strictXmlError(source: string): Error | null {
  try {
    const strictParser = new SaxesParser({ defaultXMLVersion: '1.0', forceXMLVersion: true });
    strictParser.on('xmldecl', (declaration) => {
      if (declaration.version !== '1.0') {
        throw new Error(`OPML must use XML 1.0, received XML ${declaration.version ?? 'unknown'}`);
      }
    });
    strictParser.on('doctype', () => {
      throw new Error('OPML DOCTYPE and entity declarations are not allowed');
    });
    strictParser.write(source).close();
    return null;
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}
