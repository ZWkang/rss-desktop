import { describe, expect, test } from 'vitest';

import { duplicateGroupsPath } from '@/ipc/duplicate-group/handlers';

describe('duplicate group IPC HTTP paths', () => {
  test('encodes limit and an opaque cursor without exposing the local service origin', () => {
    expect(duplicateGroupsPath({ limit: 20 })).toBe('/api/duplicate-groups?limit=20');
    expect(duplicateGroupsPath({ limit: 50, cursor: 'generation / cursor' })).toBe(
      '/api/duplicate-groups?limit=50&cursor=generation+%2F+cursor',
    );
  });

  test('rejects invalid or unknown query fields before forwarding', () => {
    expect(() => duplicateGroupsPath({ limit: 0 })).toThrow();
    expect(() => duplicateGroupsPath({ limit: 20, unknown: true } as never)).toThrow();
  });
});
