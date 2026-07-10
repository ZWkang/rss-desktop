import { describe, expect, test } from 'bun:test';

import packageJson from '../package.json';
import { runCli } from '../src/cli';

function captureCli(argv: readonly string[]): { exitCode: number; stdout: string; stderr: string } {
  let stdout = '';
  let stderr = '';

  const exitCode = runCli(argv, {
    stdout: (message) => {
      stdout += message;
    },
    stderr: (message) => {
      stderr += message;
    },
  });

  return { exitCode, stdout, stderr };
}

describe('runCli', () => {
  test('prints only the currently implemented help surface', () => {
    const result = captureCli(['--help']);

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('agent-collab');
    expect(result.stdout).toContain('用法：');
    for (const unavailableCommand of ['login', 'runtime', 'agent', 'task']) {
      expect(result.stdout).not.toContain(`  agent-collab ${unavailableCommand}`);
    }
    expect(result.stderr).toBe('');
  });

  test('prints the package version', () => {
    const result = captureCli(['--version']);

    expect(result.exitCode).toBe(0);
    expect(result.stdout.trim()).toBe(packageJson.version);
    expect(result.stderr).toBe('');
  });

  test('returns a non-zero code for unknown arguments', () => {
    const result = captureCli(['--unknown']);

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('未知参数：--unknown');
  });
});
