import { createFileRoute, useNavigate } from '@tanstack/react-router';
import type { ReactElement } from 'react';

import { getAppMetadata } from '@/actions/app';
import { getLocalServiceStatus, listFeeds } from '@/actions/feed';
import { listFolders } from '@/actions/folder';
import FeedWorkspace from '@/components/feed-workspace';

function HomePage(): ReactElement {
  const { feeds, folders, initialFolderError, initialMonitorError, metadata, status } = Route.useLoaderData();
  const navigate = useNavigate();
  return (
    <FeedWorkspace
      initialFeeds={feeds}
      initialFolderError={initialFolderError}
      initialFolders={folders}
      initialMonitorError={initialMonitorError}
      initialStatus={status}
      metadata={metadata}
      onOpenSettings={() => {
        void navigate({ to: '/settings' });
      }}
    />
  );
}

export async function loadHomePageData() {
  const [metadata, status] = await Promise.all([getAppMetadata(), getLocalServiceStatus()]);
  if (status.status !== 'ready') {
    return {
      feeds: [],
      folders: [],
      initialFolderError: null,
      initialMonitorError: null,
      metadata,
      status,
    };
  }

  const [feedResult, folderResult] = await Promise.allSettled([listFeeds(), listFolders()]);
  return {
    feeds: feedResult.status === 'fulfilled' ? feedResult.value : [],
    folders: folderResult.status === 'fulfilled' ? folderResult.value : [],
    initialFolderError:
      folderResult.status === 'rejected'
        ? folderResult.reason instanceof Error
          ? folderResult.reason.message
          : String(folderResult.reason)
        : null,
    initialMonitorError:
      feedResult.status === 'rejected'
        ? {
            kind: 'feed-list' as const,
            title: '无法读取来源列表',
            message: feedResult.reason instanceof Error ? feedResult.reason.message : String(feedResult.reason),
          }
        : null,
    metadata,
    status,
  };
}

export const Route = createFileRoute('/')({
  loader: loadHomePageData,
  component: HomePage,
});
