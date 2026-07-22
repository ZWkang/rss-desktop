import { describe, expect, test } from 'bun:test';

import {
  OPML_MAX_DOCUMENT_BYTES,
  OpmlDocumentError,
  parseOpmlDocument,
  referencedFolderPaths,
  serializeOpmlDocument,
} from './document';

const NESTED_OPML = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head><title>Subscriptions</title></head>
  <body>
    <outline text="Tech">
      <outline text="A &amp; B" title="A &amp; B" type="rss" xmlUrl="https://a.example.com/feed.xml" htmlUrl="https://a.example.com/" />
      <outline text="Nested">
        <outline text="C" xmlUrl="https://c.example.com/feed.xml" />
      </outline>
    </outline>
    <outline text="Root Feed" xmlUrl="https://root.example.com/feed.xml" />
  </body>
</opml>`;

const XML10_FORBIDDEN_CODE_POINTS = [
  ['U+0000', '\u0000'],
  ['U+0001', '\u0001'],
  ['U+000B', '\u000b'],
  ['U+000C', '\u000c'],
  ['U+001F', '\u001f'],
  ['unpaired surrogate', '\ud800'],
  ['U+FFFE', '\ufffe'],
  ['U+FFFF', '\uffff'],
] as const;

describe('parseOpmlDocument', () => {
  test('parses nested folders, root feeds, titles and htmlUrl', () => {
    const document = parseOpmlDocument(NESTED_OPML);
    expect(document.subscriptions).toEqual([
      {
        title: 'A & B',
        xmlUrl: 'https://a.example.com/feed.xml',
        htmlUrl: 'https://a.example.com/',
        folderPath: ['Tech'],
      },
      {
        title: 'C',
        xmlUrl: 'https://c.example.com/feed.xml',
        htmlUrl: null,
        folderPath: ['Tech', 'Nested'],
      },
      {
        title: 'Root Feed',
        xmlUrl: 'https://root.example.com/feed.xml',
        htmlUrl: null,
        folderPath: [],
      },
    ]);
  });

  test('collects referenced folder paths including ancestors', () => {
    const document = parseOpmlDocument(NESTED_OPML);
    expect(referencedFolderPaths(document.subscriptions)).toEqual([['Tech'], ['Tech', 'Nested']]);
  });

  test('collects empty leaves, parent-only branches, duplicate paths, and special characters deterministically', () => {
    const document = parseOpmlDocument(`<opml version="2.0"><body>
      <outline text="Solo &amp; Empty" />
      <outline text="Parent"><outline text="Child" /></outline>
      <outline text="Parent"><outline text="Child" /><outline text="Special &lt; Folder" /></outline>
    </body></opml>`);

    expect(document.subscriptions).toEqual([]);
    expect(document.folderPaths).toEqual([
      ['Solo & Empty'],
      ['Parent'],
      ['Parent', 'Child'],
      ['Parent', 'Special < Folder'],
    ]);
  });

  test('treats an empty body as zero subscriptions', () => {
    const document = parseOpmlDocument('<opml version="2.0"><head/><body></body></opml>');
    expect(document.subscriptions).toEqual([]);
    expect(referencedFolderPaths(document.subscriptions)).toEqual([]);
  });

  test('trims folder and title whitespace without rewriting case', () => {
    const document = parseOpmlDocument(
      '<opml version="2.0"><body><outline text="  Mixed Case  "><outline text="  Feed  " xmlUrl="https://x.example.com/feed.xml"/></outline></body></opml>',
    );
    expect(document.subscriptions[0]?.folderPath).toEqual(['Mixed Case']);
    expect(document.subscriptions[0]?.title).toBe('Feed');
  });

  test('rejects documents larger than the byte limit', () => {
    const filler = 'x'.repeat(OPML_MAX_DOCUMENT_BYTES);
    expect(() => parseOpmlDocument(`<opml><body><!-- ${filler} --></body></opml>`)).toThrow(OpmlDocumentError);
    try {
      parseOpmlDocument(`<opml><body><!-- ${filler} --></body></opml>`);
    } catch (error) {
      expect((error as OpmlDocumentError).code).toBe('OPML_DOCUMENT_TOO_LARGE');
    }
  });

  test('accepts a well-formed document exactly at the byte limit', () => {
    const prefix = '<opml version="2.0"><body><!--';
    const suffix = '--></body></opml>';
    const source = `${prefix}${'x'.repeat(OPML_MAX_DOCUMENT_BYTES - Buffer.byteLength(prefix + suffix))}${suffix}`;
    expect(Buffer.byteLength(source, 'utf8')).toBe(OPML_MAX_DOCUMENT_BYTES);
    expect(parseOpmlDocument(source).subscriptions).toEqual([]);
  });

  test('rejects DOCTYPE and ENTITY declarations', () => {
    expect(() => parseOpmlDocument('<!DOCTYPE opml><opml><body/></opml>')).toThrow(OpmlDocumentError);
    expect(() => parseOpmlDocument('<?xml version="1.0"?><!ENTITY x "y"><opml><body/></opml>')).toThrow(
      OpmlDocumentError,
    );
  });

  test('allows inert DOCTYPE and ENTITY text inside comments and CDATA', () => {
    const document = parseOpmlDocument(
      '<opml><body><!-- <!DOCTYPE opml> --><![CDATA[<!ENTITY harmless "text">]]></body></opml>',
    );
    expect(document.subscriptions).toEqual([]);
  });

  test('rejects malformed XML, wrong root and missing body', () => {
    expect(() => parseOpmlDocument('<opml><body>')).toThrow(OpmlDocumentError);
    expect(() => parseOpmlDocument('<rss version="2.0"><channel/></rss>')).toThrow(OpmlDocumentError);
    expect(() => parseOpmlDocument('<opml version="2.0"><head/></opml>')).toThrow(OpmlDocumentError);
  });

  test('rejects XML 1.1 declarations instead of relaxing the XML 1.0 boundary', () => {
    expect(() => parseOpmlDocument('<?xml version="1.1"?><opml version="2.0"><body/></opml>')).toThrow(
      'OPML must use XML 1.0',
    );
    expect(() =>
      parseOpmlDocument(
        '<?xml version="1.1"?><opml version="2.0"><body><outline text="&#1;" xmlUrl="https://example.com/feed"/></body></opml>',
      ),
    ).toThrow('invalid XML entity or character reference');
  });

  test('rejects boolean attributes', () => {
    const invalidDocuments = ['<opml bogus><body/></opml>', '<opml><body><outline xmlUrl/></body></opml>'];
    for (const document of invalidDocuments) {
      expect(() => parseOpmlDocument(document)).toThrow(OpmlDocumentError);
    }
  });

  test('rejects undeclared, malformed, and XML 1.0-invalid entity references before parsing', () => {
    const invalidDocuments = [
      '<opml><body><outline xmlUrl="https://example.com/&evil;"/></body></opml>',
      '<opml><body><outline text="&#1;" xmlUrl="https://example.com/feed"/></body></opml>',
      '<opml><body><outline text="&#x1;" xmlUrl="https://example.com/feed"/></body></opml>',
      '<opml><body><outline text="&#xD800;" xmlUrl="https://example.com/feed"/></body></opml>',
      '<opml><body><outline text="&#x110000;" xmlUrl="https://example.com/feed"/></body></opml>',
      '<opml><body><outline text="&amp" xmlUrl="https://example.com/feed"/></body></opml>',
      '<opml><body><outline text="&#x;" xmlUrl="https://example.com/feed"/></body></opml>',
    ];
    for (const document of invalidDocuments) {
      expect(() => parseOpmlDocument(document)).toThrow('invalid XML entity or character reference');
    }

    const document = parseOpmlDocument(
      '<opml><body><!-- &evil; is literal --><![CDATA[&#1; &evil; are literal]]></body></opml>',
    );
    expect(document.subscriptions).toEqual([]);
  });

  test('accepts predefined entities and valid XML 1.0 numeric references', () => {
    const document = parseOpmlDocument(
      '<opml><body><outline text="&amp;&lt;&gt;&quot;&apos;&#9;&#xA;&#x10FFFF;" xmlUrl="https://example.com/feed"/></body></opml>',
    );
    expect(document.subscriptions[0]?.title).toBe('&<>"\'\t\n\u{10ffff}');
  });

  test.each(XML10_FORBIDDEN_CODE_POINTS)(
    'rejects raw XML 1.0 forbidden code point %s before parsing',
    (_label, forbidden) => {
      expect(() => parseOpmlDocument(`<opml><body><!-- ${forbidden} --></body></opml>`)).toThrow(
        'character forbidden by XML 1.0',
      );
    },
  );

  test('keeps invalid feed urls as raw strings for per-item validation', () => {
    const document = parseOpmlDocument(
      '<opml version="2.0"><body><outline text="Bad" xmlUrl="not a url"/></body></opml>',
    );
    expect(document.subscriptions[0]?.xmlUrl).toBe('not a url');
  });

  test('keeps an explicitly empty xmlUrl as an invalid subscription instead of dropping it as a folder', () => {
    const document = parseOpmlDocument('<opml version="2.0"><body><outline text="Empty" xmlUrl=""/></body></opml>');
    expect(document.subscriptions).toEqual([{ title: 'Empty', xmlUrl: '', htmlUrl: null, folderPath: [] }]);
  });
});

describe('serializeOpmlDocument', () => {
  test('serializes empty folder hierarchy deterministically and preserves it through production parsing', () => {
    const input = {
      feeds: [],
      folderPaths: [['Z Empty'], ['A & B'], ['Parent', 'Child'], ['Parent']],
    };
    const first = serializeOpmlDocument(input);
    const second = serializeOpmlDocument(input);

    expect(first).toBe(second);
    expect(first).toContain('text="A &amp; B"');
    expect(parseOpmlDocument(first).folderPaths).toEqual([['A & B'], ['Parent'], ['Parent', 'Child'], ['Z Empty']]);
  });

  test('produces deterministic UTF-8 OPML 2.0 that re-parses to equivalent feeds', () => {
    const feeds = [
      {
        id: 'feed-2',
        title: 'Zebra',
        xmlUrl: 'https://z.example.com/feed.xml',
        siteUrl: 'https://z.example.com/',
        format: 'atom' as const,
        folderPath: ['Tech', 'Nested'],
      },
      {
        id: 'feed-1',
        title: 'Alpha & Co',
        xmlUrl: 'https://a.example.com/feed.xml',
        siteUrl: null,
        format: 'rss' as const,
        folderPath: ['Tech'],
      },
      {
        id: 'feed-3',
        title: 'Root',
        xmlUrl: 'https://root.example.com/feed.xml',
        siteUrl: null,
        format: 'json-feed' as const,
        folderPath: [],
      },
    ];
    const first = serializeOpmlDocument({ feeds, folderPaths: [] });
    const second = serializeOpmlDocument({ feeds, folderPaths: [] });
    expect(first).toBe(second);
    expect(first.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(first).toContain('Alpha &amp; Co');
    expect(first.indexOf('text="Root"')).toBeLessThan(first.indexOf('text="Tech"'));
    expect(first.indexOf('text="Alpha &amp; Co"')).toBeLessThan(first.indexOf('text="Nested"'));

    const reparsed = parseOpmlDocument(first);
    expect(reparsed.subscriptions.map((subscription) => subscription.xmlUrl)).toEqual([
      'https://root.example.com/feed.xml',
      'https://a.example.com/feed.xml',
      'https://z.example.com/feed.xml',
    ]);
  });

  test('serializes an empty subscription set as valid empty OPML', () => {
    const document = serializeOpmlDocument({ feeds: [], folderPaths: [] });
    expect(document).toContain('<opml version="2.0">');
    expect(document).toContain('<body></body>');
    expect(parseOpmlDocument(document).subscriptions).toEqual([]);
  });

  test('preserves XML attribute whitespace through serialize and parse', () => {
    const title = 'Tabs\tnewlines\nand carriage\rreturns';
    const folder = 'Folder\tline\ncarriage\rreturn';
    const document = serializeOpmlDocument({
      folderPaths: [],
      feeds: [
        {
          id: 'feed-whitespace',
          title,
          xmlUrl: 'https://example.com/feed.xml',
          siteUrl: null,
          format: 'rss',
          folderPath: [folder],
        },
      ],
    });

    expect(document).toContain('&#x9;');
    expect(document).toContain('&#xA;');
    expect(document).toContain('&#xD;');
    expect(parseOpmlDocument(document).subscriptions).toEqual([
      { title, xmlUrl: 'https://example.com/feed.xml', htmlUrl: null, folderPath: [folder] },
    ]);
  });

  test('refuses to emit a document larger than the shared import limit', () => {
    try {
      serializeOpmlDocument({
        folderPaths: [],
        feeds: [
          {
            id: 'feed-too-large',
            title: 'x'.repeat(OPML_MAX_DOCUMENT_BYTES),
            xmlUrl: 'https://example.com/feed.xml',
            siteUrl: null,
            format: 'rss',
            folderPath: [],
          },
        ],
      });
      throw new Error('Expected oversized OPML export to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(OpmlDocumentError);
      expect(error).toMatchObject({ code: 'OPML_EXPORT_TOO_LARGE' });
    }
  });

  test.each(XML10_FORBIDDEN_CODE_POINTS)(
    'refuses to serialize stored values containing XML 1.0 forbidden code point %s',
    (_label, forbidden) => {
      expect(() =>
        serializeOpmlDocument({
          folderPaths: [],
          feeds: [
            {
              id: 'feed-invalid',
              title: `Invalid${forbidden}Title`,
              xmlUrl: 'https://example.com/feed.xml',
              siteUrl: null,
              format: 'rss',
              folderPath: [],
            },
          ],
        }),
      ).toThrow('character forbidden by XML 1.0');
    },
  );

  test('accepts XML 1.0 code point boundaries without replacing them', () => {
    const allowed = '\u0009\u000a\u000d\u0020\ud7ff\ue000\ufffd\u{10000}\u{10ffff}';
    expect(() =>
      serializeOpmlDocument({
        folderPaths: [],
        feeds: [
          {
            id: 'feed-valid-boundaries',
            title: allowed,
            xmlUrl: 'https://example.com/feed.xml',
            siteUrl: null,
            format: 'rss',
            folderPath: [],
          },
        ],
      }),
    ).not.toThrow();
  });
});
