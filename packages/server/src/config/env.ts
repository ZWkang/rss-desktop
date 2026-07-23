import { serverEnvironmentSchema } from '@agent-collab/contracts';
import { z } from 'zod';

import type { ServerConfig, ServerEnvironment } from '../types';

const DEFAULT_SERVER_HOST = '127.0.0.1';
const DEFAULT_SERVER_PORT = 8787;
const DEFAULT_SERVICE_NAME = '@agent-collab/server';
const DEFAULT_SERVICE_VERSION = '0.1.0';
const DEFAULT_DEVELOPMENT_DATABASE_PATH = 'data/agent-collab-dev.sqlite';
const DEFAULT_DEVELOPMENT_MEDIA_CACHE_PATH = 'data/agent-collab-media-cache';

function emptyStringToUndefined(value: unknown): unknown {
  return value === '' ? undefined : value;
}

const optionalTextSchema = z.preprocess(emptyStringToUndefined, z.string().min(1).optional());
const rawServerConfigSchema = z.object({
  SERVER_HOST: z.preprocess(emptyStringToUndefined, z.literal(DEFAULT_SERVER_HOST).default(DEFAULT_SERVER_HOST)),
  SERVER_PORT: z.preprocess(
    emptyStringToUndefined,
    z.coerce.number().int().min(0).max(65_535).default(DEFAULT_SERVER_PORT),
  ),
  NODE_ENV: z.preprocess(emptyStringToUndefined, serverEnvironmentSchema.default('development')),
  SERVICE_NAME: z.preprocess(emptyStringToUndefined, z.string().min(1).default(DEFAULT_SERVICE_NAME)),
  SERVICE_VERSION: optionalTextSchema,
  npm_package_version: optionalTextSchema,
  DATABASE_PATH: optionalTextSchema,
  MEDIA_CACHE_PATH: optionalTextSchema,
  SEARCH_RESOURCES_PATH: optionalTextSchema,
  LOCAL_API_TOKEN: optionalTextSchema,
});

type RawServerConfig = z.infer<typeof rawServerConfigSchema>;

export function loadServerConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const parseResult = rawServerConfigSchema.safeParse(env);

  if (parseResult.success === false) {
    const message = parseResult.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid server environment: ${message}`);
  }

  return toServerConfig(parseResult.data);
}

function toServerConfig(rawConfig: RawServerConfig): ServerConfig {
  return {
    host: rawConfig.SERVER_HOST,
    port: rawConfig.SERVER_PORT,
    environment: rawConfig.NODE_ENV,
    serviceName: rawConfig.SERVICE_NAME,
    serviceVersion: rawConfig.SERVICE_VERSION ?? rawConfig.npm_package_version ?? DEFAULT_SERVICE_VERSION,
    databasePath: resolveDatabasePath(rawConfig.NODE_ENV, rawConfig.DATABASE_PATH),
    mediaCachePath: resolveMediaCachePath(rawConfig.NODE_ENV, rawConfig.MEDIA_CACHE_PATH),
    searchResourcesPath: rawConfig.SEARCH_RESOURCES_PATH,
    localApiToken: resolveLocalApiToken(rawConfig.NODE_ENV, rawConfig.LOCAL_API_TOKEN),
  };
}

function resolveMediaCachePath(environment: ServerEnvironment, mediaCachePath: string | undefined): string {
  if (mediaCachePath !== undefined) return mediaCachePath;
  if (environment === 'development') return DEFAULT_DEVELOPMENT_MEDIA_CACHE_PATH;
  throw new Error(`MEDIA_CACHE_PATH is required when NODE_ENV is ${environment}`);
}

function resolveDatabasePath(environment: ServerEnvironment, databasePath: string | undefined): string {
  if (databasePath !== undefined) {
    return databasePath;
  }

  if (environment === 'development') {
    return DEFAULT_DEVELOPMENT_DATABASE_PATH;
  }

  throw new Error(`DATABASE_PATH is required when NODE_ENV is ${environment}`);
}

function resolveLocalApiToken(environment: ServerEnvironment, localApiToken: string | undefined): string | undefined {
  if (localApiToken !== undefined) {
    return localApiToken;
  }

  if (environment === 'development') {
    return undefined;
  }

  throw new Error(`LOCAL_API_TOKEN is required when NODE_ENV is ${environment}`);
}
