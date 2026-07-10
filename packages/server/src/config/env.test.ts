import { describe, expect, test } from 'bun:test';

import { loadServerConfig } from './env';

describe('loadServerConfig', () => {
  test('uses Agent Collab development defaults', () => {
    const config = loadServerConfig({});

    expect(config.serviceName).toBe('@agent-collab/server');
    expect(config.databasePath).toBe('data/agent-collab-dev.sqlite');
    expect(config.host).toBe('127.0.0.1');
    expect(config.port).toBe(8787);
  });

  test('requires an explicit database path outside development', () => {
    expect(() => loadServerConfig({ NODE_ENV: 'test' })).toThrow('DATABASE_PATH is required when NODE_ENV is test');
    expect(() => loadServerConfig({ NODE_ENV: 'production' })).toThrow(
      'DATABASE_PATH is required when NODE_ENV is production',
    );
  });

  test('accepts an explicit test database path', () => {
    const config = loadServerConfig({ NODE_ENV: 'test', DATABASE_PATH: ':memory:' });

    expect(config.databasePath).toBe(':memory:');
  });

  test('surfaces invalid server configuration', () => {
    expect(() => loadServerConfig({ SERVER_PORT: '70000' })).toThrow('Invalid server environment');
  });
});
