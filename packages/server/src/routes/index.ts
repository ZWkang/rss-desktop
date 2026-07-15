import type { ServiceIndexResponse } from '@agent-collab/contracts';
import { Hono } from 'hono';

import { createHealthRoutes } from './health';
import { createFeedRoutes } from './feeds';
import type { FeedService } from '../feed/service';
import type { AppBindings, ServerConfig } from '../types';

export function createApiRoutes(config: ServerConfig, feedService: FeedService): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();

  routes.get('/', (context) => {
    const response: ServiceIndexResponse = {
      success: true,
      data: {
        serviceName: config.serviceName,
        serviceVersion: config.serviceVersion,
        endpoints: ['/api/health', '/api/feeds'],
        requestId: context.get('requestId'),
      },
    };
    return context.json(response);
  });
  routes.route('/health', createHealthRoutes(config));
  routes.route('/feeds', createFeedRoutes(feedService));

  return routes;
}
