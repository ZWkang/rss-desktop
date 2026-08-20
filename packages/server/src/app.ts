import type { ServiceIndexResponse } from '@agent-collab/contracts';
import { Hono } from 'hono';

import { createErrorResponse } from './http/responses';
import { createLogger } from './lib/logger';
import { createErrorHandler } from './middleware/error-handler';
import { createLocalApiAuth } from './middleware/local-api-auth';
import { requestContext } from './middleware/request-context';
import { createRequestLogger } from './middleware/request-logger';
import { createApiRoutes } from './routes';
import type { Logger } from './lib/logger';
import type { ContentService } from './content/service';
import type { FolderRepository } from './db/folder-repository';
import type { FeedDiscoveryService } from './feed/discovery-service';
import type { FeedService } from './feed/service';
import type { MediaService } from './media/service';
import type { OpmlService } from './opml/service';
import type { ReadingDataService } from './reading-data/service';
import type { ReadingService } from './reading/service';
import type { RevisionService } from './revision/service';
import type { SearchService } from './search/service';
import type { AdvancedSearchService } from './advanced-search/service';
import type { TagService } from './tag/service';
import type { SavedSearchService } from './saved-search/service';
import type { RuleService } from './rule/service';
import type { RuleEvaluationService } from './rule/evaluation-service';
import type { DuplicateGroupService } from './duplicate/service';
import type { App, AppBindings, ServerConfig } from './types';

export type CreateAppOptions = {
  config: ServerConfig;
  contentService: ContentService;
  feedDiscoveryService: FeedDiscoveryService;
  feedService: FeedService;
  folderRepository: FolderRepository;
  mediaService: MediaService;
  opmlService: OpmlService;
  readingDataService: ReadingDataService;
  readingService: ReadingService;
  revisionService: RevisionService;
  searchService: SearchService;
  advancedSearchService?: AdvancedSearchService;
  tagService?: TagService;
  duplicateGroupService?: DuplicateGroupService;
  savedSearchService?: SavedSearchService;
  ruleService?: RuleService;
  ruleEvaluationService?: RuleEvaluationService;
  logger?: Logger;
};

export function createApp(options: CreateAppOptions): App {
  const logger = options.logger ?? createLogger('server');
  const app = new Hono<AppBindings>();

  app.use('*', requestContext);
  app.use('*', createRequestLogger(logger.child('http')));
  app.use('*', createLocalApiAuth(options.config.localApiToken));
  app.onError(createErrorHandler(logger.child('error')));

  app.get('/', (context) => {
    const response: ServiceIndexResponse = {
      success: true,
      data: {
        serviceName: options.config.serviceName,
        serviceVersion: options.config.serviceVersion,
        endpoints: [
          '/api',
          '/api/health',
          '/api/events',
          '/api/feed-discovery',
          '/api/feeds',
          '/api/feeds/:feedId/delete-preview',
          '/api/feeds/:feedId',
          '/api/entries',
          '/api/entries/:entryId/content',
          '/api/entries/:entryId/content/extraction',
          '/api/entries/:entryId/revisions',
          '/api/entries/:entryId/revisions/:revisionId',
          ...(options.tagService === undefined
            ? []
            : [
                '/api/tags',
                '/api/tags/:tagId',
                '/api/entries/:entryId/tags',
                '/api/entries/:entryId/tags/commands',
                '/api/entries/tags/batch-commands',
                '/api/feeds/:feedId/default-tags',
                '/api/feeds/:feedId/default-tags/commands',
                '/api/feeds/:feedId/default-tags/backfill/preview',
                '/api/feeds/:feedId/default-tags/backfill',
              ]),
          '/api/folders',
          '/api/folders/:folderId',
          '/api/feeds/:feedId/folder',
          '/api/media',
          '/api/opml/preview',
          '/api/opml/import',
          '/api/opml/export',
          '/api/reading-data/preview',
          '/api/reading-data/restore',
          '/api/reading-data/export',
          '/api/reading/entries',
          '/api/reading/counts',
          '/api/reading/scope-unread-count',
          '/api/reading/scope-commands/preview',
          '/api/reading/scope-commands',
          '/api/reading/entries/batch-commands',
          '/api/reading/entries/:entryId/commands',
          '/api/reading/entries/:entryId/position',
          '/api/reading/scope-position',
          '/api/reading/anchor-window',
          '/api/reading/search',
          ...(options.advancedSearchService === undefined
            ? []
            : ['/api/reading/search/status', '/api/reading/search/rebuild']),
          ...(options.duplicateGroupService === undefined
            ? []
            : ['/api/duplicate-groups', '/api/duplicate-groups/status', '/api/duplicate-groups/rebuild']),
          ...(options.savedSearchService === undefined
            ? []
            : [
                '/api/saved-searches',
                '/api/saved-searches/:savedSearchId',
                '/api/saved-searches/:savedSearchId/entries',
              ]),
          ...(options.ruleService === undefined || options.ruleEvaluationService === undefined
            ? []
            : [
                '/api/rules',
                '/api/rules/:ruleId',
                '/api/rules/order',
                '/api/rules/evaluations/preview',
                '/api/rules/evaluations',
                '/api/rules/evaluations/:runId',
                '/api/entries/:entryId/rule-decision',
              ]),
        ],
        requestId: context.get('requestId'),
      },
    };
    return context.json(response);
  });
  app.route(
    '/api',
    createApiRoutes(
      options.config,
      options.contentService,
      options.feedDiscoveryService,
      options.feedService,
      options.folderRepository,
      options.mediaService,
      options.opmlService,
      options.readingDataService,
      options.readingService,
      options.revisionService,
      options.searchService,
      options.advancedSearchService,
      options.tagService,
      options.duplicateGroupService,
      options.savedSearchService,
      options.ruleService,
      options.ruleEvaluationService,
    ),
  );
  app.notFound((context) =>
    context.json(
      createErrorResponse({
        code: 'NOT_FOUND',
        message: `Route not found: ${context.req.method} ${new URL(context.req.url).pathname}`,
        requestId: context.get('requestId'),
      }),
      404,
    ),
  );

  return app;
}
