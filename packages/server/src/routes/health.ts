import type { HealthResponse } from '@agent-collab/contracts';
import { Hono } from 'hono';

import type { AppBindings, ServerConfig } from '../types';

export function createHealthRoutes(config: ServerConfig): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();

  routes.get('/', (context) => {
    const response: HealthResponse = {
      success: true,
      data: {
        status: 'ok',
        serviceName: config.serviceName,
        serviceVersion: config.serviceVersion,
        environment: config.environment,
        uptimeMs: Math.round(process.uptime() * 1000),
        timestampMs: Date.now(),
        requestId: context.get('requestId'),
      },
    };

    return context.json(response);
  });

  return routes;
}
