import { describe, expect, test } from 'vitest';

import { sanitizeEntryContent } from '@/lib/entry-content';
import { createMediaProtocolUrl } from '@/media/protocol';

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
