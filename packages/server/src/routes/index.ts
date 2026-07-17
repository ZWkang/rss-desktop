import type { ServiceIndexResponse } from '@agent-collab/contracts';
import { Hono } from 'hono';

import { createHealthRoutes } from './health';
import { createEntryRoutes } from './entries';
import { createFeedDiscoveryRoutes } from './feed-discovery';
import { createFeedRoutes } from './feeds';
import { createFolderRoutes } from './folders';
import { createMediaRoutes } from './media';
import { createOpmlRoutes } from './opml';
import type { FolderRepository } from '../db/folder-repository';
import type { FeedDiscoveryService } from '../feed/discovery-service';
import type { FeedService } from '../feed/service';
import type { MediaService } from '../media/service';
import type { OpmlService } from '../opml/service';
import type { AppBindings, ServerConfig } from '../types';

export function createApiRoutes(
  config: ServerConfig,
  feedDiscoveryService: FeedDiscoveryService,
  feedService: FeedService,
  folderRepository: FolderRepository,
  mediaService: MediaService,
  opmlService: OpmlService,
): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();

  routes.get('/', (context) => {
    const response: ServiceIndexResponse = {
      success: true,
      data: {
        serviceName: config.serviceName,
        serviceVersion: config.serviceVersion,
        endpoints: [
          '/api/health',
          '/api/feed-discovery',
          '/api/feeds',
          '/api/entries',
          '/api/folders',
          '/api/media',
          '/api/opml/preview',
          '/api/opml/import',
          '/api/opml/export',
        ],
        requestId: context.get('requestId'),
      },
    };
    return context.json(response);
  });
  routes.route('/health', createHealthRoutes(config));
  routes.route('/feed-discovery', createFeedDiscoveryRoutes(feedDiscoveryService));
  routes.route('/feeds', createFeedRoutes(feedService));
  routes.route('/entries', createEntryRoutes(feedService));
  routes.route('/folders', createFolderRoutes(folderRepository));
  routes.route('/media', createMediaRoutes(mediaService));
  routes.route('/opml', createOpmlRoutes(opmlService));

  return routes;
}
