import { describe, expect, it } from 'vitest';

import { getTrustedRendererMessageOrigin } from '@/utils/renderer-origin';

describe('getTrustedRendererMessageOrigin', () => {
  it('accepts the opaque origin emitted by a packaged file renderer', () => {
    expect(getTrustedRendererMessageOrigin({ origin: 'file://', protocol: 'file:' })).toBe('null');
  });

  it('keeps the concrete origin used by the development server', () => {
    expect(getTrustedRendererMessageOrigin({ origin: 'http://localhost:5173', protocol: 'http:' })).toBe(
      'http://localhost:5173',
    );
  });
});
