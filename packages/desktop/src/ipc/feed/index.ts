import {
  createFeed,
  getFeed,
  getLocalServiceStatus,
  listAllEntries,
  listEntries,
  listFeeds,
  refreshFeed,
} from './handlers';

export const feed = { createFeed, getFeed, getLocalServiceStatus, listAllEntries, listEntries, listFeeds, refreshFeed };
