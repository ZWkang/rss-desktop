import type { AppMetadata } from '@agent-collab/contracts';
import { appMetadataSchema } from '@agent-collab/contracts';
import { os } from '@orpc/server';
import { app } from 'electron';

export const getMetadata = os.handler((): AppMetadata =>
  appMetadataSchema.parse({
    productName: app.getName(),
    version: app.getVersion(),
    platform: process.platform,
  }),
);
