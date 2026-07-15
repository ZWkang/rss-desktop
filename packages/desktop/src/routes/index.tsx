import { createFileRoute } from '@tanstack/react-router';
import type { ReactElement } from 'react';

import { getAppMetadata } from '@/actions/app';
import { getLocalServiceStatus, listFeeds } from '@/actions/feed';
import FeedWorkspace from '@/components/feed-workspace';

function HomePage(): ReactElement {
  const { feeds, metadata, status } = Route.useLoaderData();
  return <FeedWorkspace initialFeeds={feeds} initialStatus={status} metadata={metadata} />;
}

export const Route = createFileRoute('/')({
  loader: async () => {
    const [metadata, status] = await Promise.all([getAppMetadata(), getLocalServiceStatus()]);
    const feeds = status.status === 'ready' ? await listFeeds() : [];
    return { feeds, metadata, status };
  },
  component: HomePage,
});
