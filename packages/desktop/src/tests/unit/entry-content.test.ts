import { describe, expect, test } from 'vitest';

import { sanitizeEntryContent, summaryToPlainText } from '@/lib/entry-content';
import { createMediaProtocolUrl } from '@/media/protocol';

describe('summaryToPlainText', () => {
  test('projects Hackaday-shaped HTML into decoded readable text without exposing image attributes or URLs', () => {
    const result = summaryToPlainText(`
      <div>
        <img
          src="https://cdn.example.com/cover.jpg"
          srcset="https://cdn.example.com/cover-2x.jpg 2x"
          data-lazy-src="https://tracker.example.com/lazy.jpg"
          alt=""
        >
      </div>
      <p>Build logs &amp; field notes&#8230; <a href="https://example.com/read-more">Read more</a></p>
    `);

    expect(result).toBe('Build logs & field notes… Read more');
    expect(result).not.toMatch(/<img|srcset|data-|https:\/\//);
  });

  test('preserves boundaries between blocks and line breaks', () => {
    expect(summaryToPlainText('<div>First paragraph</div><p>Second<br>line</p><ul><li>Third</li></ul>')).toBe(
      'First paragraph Second line Third',
    );
  });

  test('drops non-content subtrees without executing them', () => {
    Reflect.deleteProperty(window, 'summaryScriptExecuted');

    expect(
      summaryToPlainText(`
        <script>window.summaryScriptExecuted = true</script>
        <style>.hidden { display: none }</style>
        <template>template copy</template>
        <noscript>noscript copy</noscript>
        <p>Visible copy</p>
      `),
    ).toBe('Visible copy');
    expect('summaryScriptExecuted' in window).toBe(false);
  });

  test('keeps plain text punctuation while normalizing Unicode whitespace', () => {
    expect(summaryToPlainText('  普通摘要，punctuation stays!\u00a0\n 下一句。  ')).toBe(
      '普通摘要，punctuation stays! 下一句。',
    );
  });

  test('preserves comparison markers in plain text while decoding entities and normalizing whitespace', () => {
    expect(summaryToPlainText('  x<y and z>q\u00a0 &amp;\n ready  ')).toBe('x<y and z>q & ready');
  });

  test('drops ignored SVG and foreign-content subtrees by local name', () => {
    expect(
      summaryToPlainText(`
        <svg>
          <script>svg script copy</script>
          <style>svg style copy</style>
          <text>SVG visible</text>
          <foreignObject>
            <script>foreign script copy</script>
            <style>foreign style copy</style>
            <p>Foreign visible</p>
          </foreignObject>
        </svg>
      `),
    ).toBe('SVG visible Foreign visible');
  });

  test.each([null, '', ' \n\t\u00a0 ', '<div><img src="https://cdn.example.com/only-image.jpg"></div>'])(
    'returns null when no readable summary remains: %s',
    (value) => {
      expect(summaryToPlainText(value)).toBeNull();
    },
  );
});

describe('sanitizeEntryContent', () => {
  test('removes active content, dangerous attributes, and unsupported URLs', () => {
    const result = sanitizeEntryContent({
      html: `
        <script>window.pwned = true</script>
        <style>body { display: none }</style>
        <p class="tracking" style="color:red" onclick="window.pwned=true">Safe text</p>
        <a href="javascript:alert(1)">bad link</a>
        <img src="data:image/png;base64,abc" onerror="alert(1)" />
        <iframe src="https://evil.example"></iframe>
        <svg><script>alert(1)</script></svg>
      `,
      baseUrl: 'https://example.com/posts/1',
      imageMode: 'automatic',
    });

    expect(result.html).toContain('<p>Safe text</p>');
    expect(result.html).not.toMatch(/script|style=|class=|onclick|javascript:|data:image|iframe|svg/i);
    expect(result.firstImageUrl).toBeNull();
  });

  test('preserves readable article structure and normalizes links and automatic images', () => {
    const result = sanitizeEntryContent({
      html: `
        <h2>Heading</h2><p><strong>Strong</strong> copy.</p>
        <blockquote>Quote</blockquote><pre><code>const ok = true</code></pre>
        <a href="../original">Original</a>
        <figure><img src="/images/cover.png" alt="Cover"><figcaption>Caption</figcaption></figure>
        <table><tbody><tr><td>Cell</td></tr></tbody></table>
      `,
      baseUrl: 'https://example.com/posts/1',
      imageMode: 'automatic',
    });

    expect(result.html).toContain('href="https://example.com/original"');
    expect(result.html).toContain(`src="${createMediaProtocolUrl('https://example.com/images/cover.png')}"`);
    expect(result.html).toContain('rel="noopener noreferrer"');
    expect(result.html).toContain('<figcaption>Caption</figcaption>');
    expect(result.html).toContain('<table>');
    expect(result.firstImageUrl).toBe('https://example.com/images/cover.png');
  });

  test('renders on-demand and blocked images without creating a requestable src', () => {
    const html = '<p>Before</p><img src="https://cdn.example.com/photo.jpg" alt="Remote photo">';
    const onDemand = sanitizeEntryContent({ html, baseUrl: null, imageMode: 'on-demand' });
    const blocked = sanitizeEntryContent({ html, baseUrl: null, imageMode: 'blocked' });

    expect(onDemand.html).toContain('data-load-image="https://cdn.example.com/photo.jpg"');
    expect(onDemand.html).toContain('加载图片');
    expect(onDemand.html).not.toContain('<img');
    expect(blocked.html).toContain('已阻止图片：Remote photo');
    expect(blocked.html).not.toContain('agent-collab-media:');
    expect(blocked.html).not.toContain('<img');
  });
});
