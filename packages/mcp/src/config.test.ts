import { describe, expect, test } from 'bun:test';

import { loadMcpConfig } from './config';

describe('MCP runtime configuration', () => {
  test('strictly loads a fixed loopback host, non-privileged port, business API, token, and version', () => {
    const config = loadMcpConfig({
      NODE_ENV: 'production',
      MCP_HOST: '127.0.0.1',
      MCP_PORT: '49051',
      MCP_BUSINESS_API_BASE_URL: 'http://127.0.0.1:43123',
      LOCAL_API_TOKEN: 'local-secret',
      MCP_SERVICE_VERSION: '0.1.0',
    });

    expect(config).toEqual({
      environment: 'production',
      host: '127.0.0.1',
      port: 49_051,
      businessApiBaseUrl: new URL('http://127.0.0.1:43123/'),
      localApiToken: 'local-secret',
      serviceName: '@agent-collab/mcp',
      serviceVersion: '0.1.0',
    });
  });

  test('rejects missing or unsafe configuration without echoing secret values', () => {
    const base = {
      NODE_ENV: 'test',
      MCP_HOST: '127.0.0.1',
      MCP_PORT: '49051',
      MCP_BUSINESS_API_BASE_URL: 'http://127.0.0.1:43123',
      LOCAL_API_TOKEN: 'must-not-appear',
      MCP_SERVICE_VERSION: '0.1.0',
    };

    for (const environment of [
      { ...base, MCP_HOST: '0.0.0.0' },
      { ...base, MCP_PORT: '0' },
      { ...base, MCP_PORT: '65536' },
      { ...base, MCP_BUSINESS_API_BASE_URL: 'http://192.168.1.2:43123' },
      { ...base, MCP_BUSINESS_API_BASE_URL: 'http://127.0.0.1:43123/api?token=must-not-appear' },
      { ...base, LOCAL_API_TOKEN: '' },
    ]) {
      expect(() => loadMcpConfig(environment)).toThrow();
      try {
        loadMcpConfig(environment);
      } catch (error) {
        expect(error).toMatchObject({ code: 'MCP_INVALID_CONFIG', stage: 'configuration' });
        expect(String(error)).not.toContain('must-not-appear');
      }
    }
  });
});
