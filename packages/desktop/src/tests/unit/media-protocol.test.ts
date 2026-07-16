import { describe, expect, test, vi } from 'vitest';

import { createMediaProtocolHandler, createMediaProtocolUrl, parseMediaProtocolUrl } from '@/media/protocol';

describe('media protocol', () => {
  test('round-trips one validated HTTP image URL', () => {
    const sourceUrl = 'https://example.com/image.png?width=800';
    const protocolUrl = createMediaProtocolUrl(sourceUrl);

    expect(protocolUrl.startsWith('agent-collab-media://image/')).toBe(true);
    expect(parseMediaProtocolUrl(protocolUrl)).toBe(sourceUrl);
    expect(() => createMediaProtocolUrl('file:///tmp/image.png')).toThrow();
    expect(() => createMediaProtocolUrl('https://reader:secret@example.com/image.png')).toThrow();
    expect(() => parseMediaProtocolUrl('agent-collab-media://other/value')).toThrow();
  });

  test('forwards through the authenticated local-service request client', async () => {
    const response = new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } });
    const request = vi.fn().mockResolvedValue(response);
    const handler = createMediaProtocolHandler(() => ({ request }));
    const sourceUrl = 'https://example.com/image.png';

    await expect(handler(new Request(createMediaProtocolUrl(sourceUrl)))).resolves.toBe(response);
    expect(request).toHaveBeenCalledWith(`/api/media?url=${encodeURIComponent(sourceUrl)}`);
  });
});
