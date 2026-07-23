import type { ServerEnvironment } from '@agent-collab/contracts';
import type { Hono } from 'hono';

export type { ServerEnvironment };

export type ServerConfig = {
  host: '127.0.0.1';
  port: number;
  environment: ServerEnvironment;
  serviceName: string;
  serviceVersion: string;
  databasePath: string;
  mediaCachePath: string;
  searchResourcesPath?: string;
  localApiToken?: string;
};

export type AppBindings = {
  Variables: {
    requestId: string;
  };
};

export type App = Hono<AppBindings>;

export type RunningServer = {
  app: App;
  config: ServerConfig;
  server: Bun.Server<undefined>;
  close: () => Promise<void>;
};
