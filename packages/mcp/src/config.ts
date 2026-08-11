import { MCP_LOOPBACK_HOST, type McpServiceErrorCode } from '@agent-collab/contracts';
import { z } from 'zod';

const nonEmptySecretSchema = z
  .string()
  .min(1)
  .refine((value) => value.trim().length > 0, 'Expected a non-empty value');

const businessApiBaseUrlSchema = z
  .string()
  .url()
  .transform((value, context) => {
    const url = new URL(value);
    const port = Number(url.port);
    if (
      url.protocol !== 'http:' ||
      url.hostname !== MCP_LOOPBACK_HOST ||
      url.username.length > 0 ||
      url.password.length > 0 ||
      url.pathname !== '/' ||
      url.search.length > 0 ||
      url.hash.length > 0 ||
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65_535
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Expected an explicit loopback HTTP service origin',
      });
      return z.NEVER;
    }
    return url;
  });

const runtimeEnvironmentSchema = z
  .object({
    NODE_ENV: z.enum(['test', 'production']),
    MCP_HOST: z.literal(MCP_LOOPBACK_HOST),
    MCP_PORT: z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1_024).max(65_535)),
    MCP_BUSINESS_API_BASE_URL: businessApiBaseUrlSchema,
    LOCAL_API_TOKEN: nonEmptySecretSchema,
    MCP_SERVICE_VERSION: z.string().trim().min(1),
  })
  .strict();

export type McpRuntimeConfig = {
  environment: 'test' | 'production';
  host: typeof MCP_LOOPBACK_HOST;
  port: number;
  businessApiBaseUrl: URL;
  localApiToken: string;
  serviceName: '@agent-collab/mcp';
  serviceVersion: string;
};

export class McpConfigurationError extends Error {
  readonly code: Extract<McpServiceErrorCode, 'MCP_INVALID_CONFIG'> = 'MCP_INVALID_CONFIG';
  readonly stage = 'configuration' as const;

  constructor() {
    super('The MCP sidecar configuration is invalid');
    this.name = 'McpConfigurationError';
  }
}

export function loadMcpConfig(environment: Record<string, string | undefined> = process.env): McpRuntimeConfig {
  const parsed = runtimeEnvironmentSchema.safeParse({
    NODE_ENV: environment.NODE_ENV,
    MCP_HOST: environment.MCP_HOST,
    MCP_PORT: environment.MCP_PORT,
    MCP_BUSINESS_API_BASE_URL: environment.MCP_BUSINESS_API_BASE_URL,
    LOCAL_API_TOKEN: environment.LOCAL_API_TOKEN,
    MCP_SERVICE_VERSION: environment.MCP_SERVICE_VERSION,
  });
  if (!parsed.success) throw new McpConfigurationError();

  return {
    environment: parsed.data.NODE_ENV,
    host: parsed.data.MCP_HOST,
    port: parsed.data.MCP_PORT,
    businessApiBaseUrl: parsed.data.MCP_BUSINESS_API_BASE_URL,
    localApiToken: parsed.data.LOCAL_API_TOKEN,
    serviceName: '@agent-collab/mcp',
    serviceVersion: parsed.data.MCP_SERVICE_VERSION,
  };
}

export function parseBusinessApiBaseUrl(value: URL): URL {
  const parsed = businessApiBaseUrlSchema.safeParse(value.toString());
  if (!parsed.success) throw new McpConfigurationError();
  return parsed.data;
}
