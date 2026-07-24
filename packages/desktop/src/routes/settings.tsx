import { createFileRoute } from '@tanstack/react-router';
import type { ReactElement } from 'react';

import SettingsShell from '@/components/settings/settings-shell';

function SettingsPage(): ReactElement {
  return <SettingsShell />;
}

export const Route = createFileRoute('/settings')({
  component: SettingsPage,
});
