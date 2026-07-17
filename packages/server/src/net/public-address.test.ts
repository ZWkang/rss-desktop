import { describe, expect, test } from 'bun:test';

import { createPublicAddressPolicy, defaultPublicAddressPolicy, PublicAddressResolutionError } from './public-address';

describe('public address policy', () => {
  test('rejects the deprecated fec0::/10 site-local range for literals and resolved hostnames', async () => {
    await expect(defaultPublicAddressPolicy.assertAllowed(new URL('https://[fec0::1]/feed'))).rejects.toThrow(
      'blocked address',
    );
    await expect(defaultPublicAddressPolicy.assertAllowed(new URL('https://[feff::1]/feed'))).rejects.toThrow(
      'blocked address',
    );

    const policy = createPublicAddressPolicy(async () => ['fec0::1', '8.8.8.8']);
    await expect(policy.assertAllowed(new URL('https://feeds.example.test/feed'))).rejects.toThrow('blocked address');
  });

  test('exposes DNS lookup failures as resolution errors', async () => {
    const failure = new Error('fixture DNS failure');
    const policy = createPublicAddressPolicy(async () => {
      throw failure;
    });

    const error = await policy.assertAllowed(new URL('https://feeds.example.test/feed')).catch((reason) => reason);
    expect(error).toBeInstanceOf(PublicAddressResolutionError);
    expect((error as Error).cause).toBe(failure);
  });
});
