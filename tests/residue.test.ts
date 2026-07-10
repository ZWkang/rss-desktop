import { describe, expect, test } from 'bun:test';

import { findResidueInText } from '../scripts/check-residue';

describe('residue checker', () => {
  test('reports legacy domain identifiers outside the checker allowlist', () => {
    const findings = findResidueInText('packages/example/src/legacy.ts', 'const app = "StockBuddy";');

    expect(findings).toHaveLength(1);
    expect(findings[0]?.rule).toBe('legacy-brand');
  });

  test('accepts neutral Agent Collab source text', () => {
    const findings = findResidueInText('packages/example/src/index.ts', 'export const appName = "Agent Collab";');

    expect(findings).toEqual([]);
  });

  test('allows the checker and its focused test to define forbidden patterns', () => {
    expect(findResidueInText('scripts/check-residue.ts', 'StockBuddy')).toEqual([]);
    expect(findResidueInText('tests/residue.test.ts', 'StockBuddy')).toEqual([]);
  });
});
