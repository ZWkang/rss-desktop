import type { ServiceIndexResponse } from '@agent-collab/contracts';
import { Hono } from 'hono';

import { createHealthRoutes } from './health';
import { createEntryRoutes } from './entries';
import { createFeedRoutes } from './feeds';
import { createMediaRoutes } from './media';
import type { FeedService } from '../feed/service';
import type { MediaService } from '../media/service';
import type { AppBindings, ServerConfig } from '../types';

export function createApiRoutes(
  config: ServerConfig,
  feedService: FeedService,
  mediaService: MediaService,
): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();

  routes.get('/', (context) => {
    const response: ServiceIndexResponse = {
      success: true,
      data: {
        serviceName: config.serviceName,
        serviceVersion: config.serviceVersion,
        endpoints: ['/api/health', '/api/feeds', '/api/entries', '/api/media'],
        requestId: context.get('requestId'),
      },
    };
    return context.json(response);
  });
  routes.route('/health', createHealthRoutes(config));
  routes.route('/feeds', createFeedRoutes(feedService));
  routes.route('/entries', createEntryRoutes(feedService));
  routes.route('/media', createMediaRoutes(mediaService));

  return routes;
}
