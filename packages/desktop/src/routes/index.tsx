import { createFileRoute } from '@tanstack/react-router';
import type { ReactElement } from 'react';

import { getAppMetadata } from '@/actions/app';
import RepositoryStatus from '@/components/repository-status';

function HomePage(): ReactElement {
  const metadata = Route.useLoaderData();
  return <RepositoryStatus metadata={metadata} />;
}

export const Route = createFileRoute('/')({
  loader: getAppMetadata,
  component: HomePage,
});
