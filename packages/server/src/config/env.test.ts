import { describe, expect, test } from 'bun:test';

import { loadServerConfig } from './env';

describe('loadServerConfig', () => {
  test('uses Agent Collab development defaults', () => {
    const config = loadServerConfig({});

    expect(config.serviceName).toBe('@agent-collab/server');
    expect(config.databasePath).toBe('data/agent-collab-dev.sqlite');
    expect(config.mediaCachePath).toBe('data/agent-collab-media-cache');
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
    const config = loadServerConfig({
      NODE_ENV: 'test',
      DATABASE_PATH: ':memory:',
      MEDIA_CACHE_PATH: '/tmp/agent-collab-media-cache',
      LOCAL_API_TOKEN: 'test-token',
    });

    expect(config.databasePath).toBe(':memory:');
    expect(config.mediaCachePath).toBe('/tmp/agent-collab-media-cache');
  });

  test('accepts port zero so the desktop sidecar can use an operating-system assigned port', () => {
    const config = loadServerConfig({
      NODE_ENV: 'development',
      DATABASE_PATH: '/tmp/agent-collab-sidecar.sqlite',
      MEDIA_CACHE_PATH: '/tmp/agent-collab-media-cache',
      SERVER_PORT: '0',
    });

    expect(config.port).toBe(0);
  });

  test('requires and exposes a local API token for a production sidecar', () => {
    expect(() =>
      loadServerConfig({
        NODE_ENV: 'production',
        DATABASE_PATH: '/tmp/agent-collab-sidecar.sqlite',
        MEDIA_CACHE_PATH: '/tmp/agent-collab-media-cache',
      }),
    ).toThrow('LOCAL_API_TOKEN is required when NODE_ENV is production');

    const config = loadServerConfig({
      NODE_ENV: 'production',
      DATABASE_PATH: '/tmp/agent-collab-sidecar.sqlite',
      MEDIA_CACHE_PATH: '/tmp/agent-collab-media-cache',
      LOCAL_API_TOKEN: 'desktop-launch-token',
    });

    expect(config.localApiToken).toBe('desktop-launch-token');
  });

  test('surfaces invalid server configuration', () => {
    expect(() => loadServerConfig({ SERVER_PORT: '70000' })).toThrow('Invalid server environment');
  });
});
