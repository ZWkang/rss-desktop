import { afterEach, describe, expect, test } from 'bun:test';
import { AGENT_CAPABILITY_REGISTRY, agentToolErrorEnvelopeSchema } from '@agent-collab/contracts';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

import { createBusinessApiClient, createMcpHttpApp, createReadingToolExecutor } from './index';

let server: Bun.Server<undefined> | undefined;
let closeHandler: (() => Promise<void>) | undefined;

afterEach(async () => {
  if (server !== undefined) {
    await server.stop(true);
    server = undefined;
  }
  if (closeHandler !== undefined) {
    await closeHandler();
    closeHandler = undefined;
  }
});

describe('official MCP v2 Streamable HTTP protocol', () => {
  test('serves modern discover and stateless legacy initialize with the same ordered tools', async () => {
    const endpoint = await startFixture();

    const modern = new Client(
      { name: 'modern-test-client', version: '1.0.0' },
      { versionNegotiation: { mode: { pin: '2026-07-28' } } },
    );
    const legacy = new Client(
      { name: 'legacy-test-client', version: '1.0.0' },
      { versionNegotiation: { mode: 'legacy' } },
    );
    try {
      await modern.connect(new StreamableHTTPClientTransport(endpoint));
      await legacy.connect(new StreamableHTTPClientTransport(endpoint));
      expect(modern.getProtocolEra()).toBe('modern');
      expect(modern.getDiscoverResult()).toBeDefined();
      expect(legacy.getProtocolEra()).toBe('legacy');
      expect(legacy.getDiscoverResult()).toBeUndefined();
      for (const capabilities of [modern.getServerCapabilities(), legacy.getServerCapabilities()]) {
        expect(capabilities).toHaveProperty('tools');
        expect(capabilities).not.toHaveProperty('resources');
        expect(capabilities).not.toHaveProperty('prompts');
      }

      const expectedNames = AGENT_CAPABILITY_REGISTRY.map((descriptor) => descriptor.toolName);
      const modernTools = await modern.listTools();
      const legacyTools = await legacy.listTools();
      expect(modernTools.tools.map((tool) => tool.name)).toEqual(expectedNames);
      expect(legacyTools.tools.map((tool) => tool.name)).toEqual(expectedNames);
      expect(
        legacyTools.tools.map(({ name, description, inputSchema, outputSchema, annotations }) => ({
          name,
          description,
          inputSchema,
          outputSchema,
          annotations,
        })),
      ).toEqual(
        modernTools.tools.map(({ name, description, inputSchema, outputSchema, annotations }) => ({
          name,
          description,
          inputSchema,
          outputSchema,
          annotations,
        })),
      );
      expect(modernTools.tools.map((tool) => tool.description)).toEqual(
        AGENT_CAPABILITY_REGISTRY.map((descriptor) => descriptor.description),
      );
      for (const tool of modernTools.tools) {
        expect(tool.inputSchema).toMatchObject({ type: 'object', additionalProperties: false });
      }

      const malformed = await modern.callTool({
        name: 'reading_mark_entry_read',
        arguments: { entryId: '', command: 'mark-read' },
      });
      expect(malformed.isError).toBe(true);
      expect(agentToolErrorEnvelopeSchema.parse(malformed.structuredContent)).toMatchObject({
        success: false,
        error: { code: 'INVALID_REQUEST' },
      });
      expect(malformed.content).toEqual([{ type: 'text', text: JSON.stringify(malformed.structuredContent) }]);

      const legacyMalformed = await legacy.callTool({
        name: 'reading_mark_entry_read',
        arguments: { entryId: '', command: 'mark-read' },
      });
      expect(legacyMalformed.isError).toBe(true);
      expect(agentToolErrorEnvelopeSchema.parse(legacyMalformed.structuredContent)).toMatchObject({
        success: false,
        error: { version: 1, code: 'INVALID_REQUEST', message: 'The tool input is invalid' },
      });
      expect(legacyMalformed.content).toEqual([
        { type: 'text', text: JSON.stringify(legacyMalformed.structuredContent) },
      ]);
    } finally {
      await Promise.all([modern.close(), legacy.close()]);
    }
  });

  test('accepts native and loopback origins but rejects unsafe Host and Origin values with 403', async () => {
    const endpoint = await startFixture();
    const withoutOrigin = await fetch(endpoint, { method: 'GET' });
    expect(withoutOrigin.status).not.toBe(403);
    const loopbackOrigin = await fetch(endpoint, {
      method: 'GET',
      headers: { origin: 'http://localhost:3000' },
    });
    expect(loopbackOrigin.status).not.toBe(403);
    const localhostHost = await fetch(endpoint, {
      method: 'GET',
      headers: { host: `localhost:${endpoint.port}` },
    });
    expect(localhostHost.status).not.toBe(403);

    for (const origin of ['https://example.com', 'null', 'not a url']) {
      const response = await fetch(endpoint, { method: 'GET', headers: { origin } });
      expect(response.status).toBe(403);
    }
    const unsafeHost = await fetch(endpoint, { method: 'GET', headers: { host: 'example.com' } });
    expect(unsafeHost.status).toBe(403);
    const malformedHost = await fetch(endpoint, { method: 'GET', headers: { host: 'not a valid host' } });
    expect(malformedHost.status).toBe(403);
  });
});

async function startFixture(): Promise<URL> {
  const executor = createReadingToolExecutor({
    client: createBusinessApiClient({
      baseUrl: new URL('http://127.0.0.1:65535'),
      localApiToken: 'protocol-fixture-token',
    }),
  });
  const mcp = createMcpHttpApp({ executor, serviceVersion: '0.1.0' });
  closeHandler = mcp.close;
  server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: (request) => mcp.app.fetch(request) });
  return new URL(`http://127.0.0.1:${server.port}/mcp`);
}
