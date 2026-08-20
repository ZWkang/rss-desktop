import type { ServiceIndexResponse } from '@agent-collab/contracts';
import { Hono } from 'hono';

import { createHealthRoutes } from './health';
import { createEntryContentRoutes } from './content';
import { createEntryRoutes } from './entries';
import { createBusinessEventRoutes } from './events';
import { createFeedDiscoveryRoutes } from './feed-discovery';
import { createFeedRoutes } from './feeds';
import { createFeedFolderRoutes, createFolderRoutes } from './folders';
import { createMediaRoutes } from './media';
import { createOpmlRoutes } from './opml';
import { createReadingRoutes } from './reading';
import { createReadingDataRoutes } from './reading-data';
import { createEntryRevisionRoutes } from './revisions';
import { createSearchRoutes } from './search';
import { createTagRoutes } from './tags';
import { createDuplicateGroupRoutes } from './duplicate-groups';
import { createSavedSearchRoutes } from './saved-searches';
import { createRuleRoutes } from './rules';
import type { FolderRepository } from '../db/folder-repository';
import type { ContentService } from '../content/service';
import type { FeedDiscoveryService } from '../feed/discovery-service';
import type { FeedService } from '../feed/service';
import { createFolderService } from '../folder/service';
import type { MediaService } from '../media/service';
import type { OpmlService } from '../opml/service';
import type { ReadingDataService } from '../reading-data/service';
import type { ReadingService } from '../reading/service';
import type { RevisionService } from '../revision/service';
import type { SearchService } from '../search/service';
import type { AdvancedSearchService } from '../advanced-search/service';
import type { TagService } from '../tag/service';
import type { SavedSearchService } from '../saved-search/service';
import type { RuleService } from '../rule/service';
import type { RuleEvaluationService } from '../rule/evaluation-service';
import type { DuplicateGroupService } from '../duplicate/service';
import type { AppBindings, ServerConfig } from '../types';

export function createApiRoutes(
  config: ServerConfig,
  contentService: ContentService,
  feedDiscoveryService: FeedDiscoveryService,
  feedService: FeedService,
  folderRepository: FolderRepository,
  mediaService: MediaService,
  opmlService: OpmlService,
  readingDataService: ReadingDataService,
  readingService: ReadingService,
  revisionService: RevisionService,
  searchService: SearchService,
  advancedSearchService?: AdvancedSearchService,
  tagService?: TagService,
  duplicateGroupService?: DuplicateGroupService,
  savedSearchService?: SavedSearchService,
  ruleService?: RuleService,
  ruleEvaluationService?: RuleEvaluationService,
): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();
  const folderService = createFolderService({ repository: folderRepository });

  routes.get('/', (context) => {
    const response: ServiceIndexResponse = {
      success: true,
      data: {
        serviceName: config.serviceName,
        serviceVersion: config.serviceVersion,
        endpoints: [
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
          ...(tagService === undefined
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
          ...(advancedSearchService === undefined ? [] : ['/api/reading/search/status', '/api/reading/search/rebuild']),
          ...(duplicateGroupService === undefined
            ? []
            : ['/api/duplicate-groups', '/api/duplicate-groups/status', '/api/duplicate-groups/rebuild']),
          ...(savedSearchService === undefined
            ? []
            : [
                '/api/saved-searches',
                '/api/saved-searches/:savedSearchId',
                '/api/saved-searches/:savedSearchId/entries',
              ]),
          ...(ruleService === undefined || ruleEvaluationService === undefined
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
  routes.route('/health', createHealthRoutes(config));
  routes.route('/events', createBusinessEventRoutes(readingService.eventBus));
  routes.route('/feed-discovery', createFeedDiscoveryRoutes(feedDiscoveryService));
  routes.route('/feeds', createFeedRoutes(feedService));
  routes.route('/feeds', createFeedFolderRoutes(folderService));
  routes.route('/entries', createEntryRoutes(feedService));
  routes.route('/entries', createEntryContentRoutes(contentService));
  routes.route('/entries', createEntryRevisionRoutes(revisionService));
  if (tagService !== undefined) routes.route('/', createTagRoutes(tagService));
  routes.route('/folders', createFolderRoutes(folderService));
  routes.route('/media', createMediaRoutes(mediaService));
  routes.route('/opml', createOpmlRoutes(opmlService));
  routes.route('/reading-data', createReadingDataRoutes(readingDataService));
  routes.route('/reading', createReadingRoutes(readingService));
  routes.route('/reading/search', createSearchRoutes(searchService, advancedSearchService));
  if (duplicateGroupService !== undefined) {
    routes.route('/duplicate-groups', createDuplicateGroupRoutes(duplicateGroupService));
  }
  if (savedSearchService !== undefined) {
    routes.route('/saved-searches', createSavedSearchRoutes(savedSearchService));
  }
  if (ruleService !== undefined && ruleEvaluationService !== undefined) {
    routes.route('/', createRuleRoutes(ruleService, ruleEvaluationService));
  }

  return routes;
}
