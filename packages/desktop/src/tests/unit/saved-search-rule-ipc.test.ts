import { describe, expect, test } from 'vitest';

import { savedSearchEntriesPath, savedSearchPath } from '@/ipc/saved-search/handlers';
import { ruleHistoryPath, rulePath } from '@/ipc/rule/handlers';

describe('Saved Search and Rule IPC HTTP paths', () => {
  test('encodes definition ids and cursor query values without exposing the service origin', () => {
    expect(savedSearchPath('saved / one')).toBe('/api/saved-searches/saved%20%2F%20one');
    expect(
      savedSearchEntriesPath({
        savedSearchId: 'saved / one',
        limit: 25,
        cursor: 'cursor / one',
      }),
    ).toBe('/api/saved-searches/saved%20%2F%20one/entries?limit=25&cursor=cursor+%2F+one');
    expect(rulePath('rule / one')).toBe('/api/rules/rule%20%2F%20one');
    expect(ruleHistoryPath({ limit: 20, cursor: 'cursor / one' })).toBe(
      '/api/rules/evaluations?limit=20&cursor=cursor+%2F+one',
    );
  });
});
