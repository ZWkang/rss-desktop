import type { AppMetadata } from '@agent-collab/contracts';
import { appMetadataSchema } from '@agent-collab/contracts';

import { ipc } from '@/ipc/manager';

export async function getAppMetadata(): Promise<AppMetadata> {
  const metadata = await ipc.client.app.getMetadata();
  return appMetadataSchema.parse(metadata);
}
