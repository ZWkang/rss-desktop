import { createRootRoute, Outlet } from '@tanstack/react-router';
import type { ReactElement } from 'react';

import BaseLayout from '@/layouts/base-layout';

function Root(): ReactElement {
  return (
    <BaseLayout>
      <Outlet />
    </BaseLayout>
  );
}

export const Route = createRootRoute({ component: Root });
