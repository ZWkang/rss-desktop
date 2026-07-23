import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { CONTENT_EXTRACTOR_VERSION, extractArticleContent } from './extractor';

const encoder = new TextEncoder();

let resourceServer: Bun.Server<undefined>;
let requestedResources: string[];
let baseUrl: string;

beforeEach(() => {
  requestedResources = [];
  resourceServer = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      requestedResources.push(new URL(request.url).pathname);
      return new Response('unexpected');
    },
  });
  baseUrl = `http://${resourceServer.hostname}:${resourceServer.port}`;
});

afterEach(async () => {
  await resourceServer.stop(true);
});

describe('extractArticleContent', () => {
  test('extracts deterministic article content, removes navigation noise, and normalizes relative URLs', () => {
    const html = `<!doctype html>
      <html><head><title>页面标题</title></head><body>
        <nav>首页 导航 登录 注册</nav>
        <main>
          <article>
            <h1>真正标题</h1>
            <p>${'这是可阅读的中文正文，用于证明 Readability 会选择文章主体而不是导航区域。'.repeat(12)}</p>
            <p><a href="/more#section">继续阅读</a><img src="./cover.png#preview" alt="封面"></p>
          </article>
        </main>
        <footer>页脚噪声</footer>
      </body></html>`;
    const first = extractArticleContent({
      body: encoder.encode(html),
      finalUrl: 'https://example.com/posts/1',
      contentType: 'text/html; charset=utf-8',
    });
    const second = extractArticleContent({
      body: encoder.encode(html),
      finalUrl: 'https://example.com/posts/1',
      contentType: 'text/html; charset=utf-8',
    });

    expect(CONTENT_EXTRACTOR_VERSION).toBe('readability-v1');
    expect(first).toEqual(second);
    expect(first.contentText).toContain('真正标题');
    expect(first.contentText).not.toContain('登录 注册');
    expect(first.contentHtml).toContain('href="https://example.com/more"');
    expect(first.contentHtml).toContain('src="https://example.com/posts/cover.png"');
    expect(first.contentHash).toMatch(/^[0-9a-f]{64}$/);
  });

  test('sanitizes active content and does not execute scripts or load subresources', () => {
    const html = `<!doctype html><html><body><article>
      <h1 id="headline" class="hero" style="color:red" onclick="globalThis.__contentExecuted = true">安全标题</h1>
      <p>${'足够长的正文内容用于稳定触发文章提取，同时包含多种恶意节点与属性。'.repeat(16)}</p>
      <script>fetch('${baseUrl}/script-executed')</script>
      <style>body { display: none }</style>
      <form action="${baseUrl}/submit"><input name="secret"></form>
      <iframe src="${baseUrl}/frame"></iframe>
      <svg><script>fetch('${baseUrl}/svg-script')</script></svg>
      <img src="${baseUrl}/image" onerror="fetch('${baseUrl}/onerror')">
      <a href="javascript:alert(1)">危险链接</a>
      <a href="https://reader:secret@example.com/private">凭据链接</a>
    </article></body></html>`;
    const result = extractArticleContent({
      body: encoder.encode(html),
      finalUrl: `${baseUrl}/article`,
      contentType: 'text/html',
    });

    expect(result.contentHtml).not.toMatch(/script|style=|onclick|onerror|<form|<iframe|<svg|<input/i);
    expect(result.contentHtml).not.toContain('javascript:');
    expect(result.contentHtml).not.toContain('reader:secret');
    expect(result.contentHtml).not.toContain('class=');
    expect(result.contentHtml).not.toContain('id=');
    expect(requestedResources).toEqual([]);
  });

  test('returns stable no-article and parse failures without exposing source HTML', () => {
    const noArticleError = (() => {
      try {
        extractArticleContent({
          body: encoder.encode('<html><body></body></html>'),
          finalUrl: 'https://example.com/empty',
          contentType: 'text/html',
        });
      } catch (error) {
        return error;
      }
    })();
    expect(noArticleError).toMatchObject({ code: 'CONTENT_NO_ARTICLE' });
    expect((noArticleError as Error).message).not.toContain('<body>');

    const parseError = (() => {
      try {
        extractArticleContent({
          body: encoder.encode('<article><p>broken'),
          finalUrl: 'https://example.com/broken',
          contentType: 'application/xhtml+xml',
        });
      } catch (error) {
        return error;
      }
    })();
    expect(parseError).toMatchObject({ code: 'CONTENT_PARSE_FAILED' });
    expect((parseError as Error).message).not.toContain('<article>');
  });
});
