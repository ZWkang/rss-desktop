import {
  readingDataCancelImportResultSchema,
  readingDataExportFileResultSchema,
  readingDataRestoreActionResultSchema,
  readingDataSelectImportResultSchema,
} from '@agent-collab/contracts';
import { os } from '@orpc/server';

import { ipcContext } from '../context';
import { readingDataSessionInputSchema } from './schemas';

export const selectImportFile = os
  .use(ipcContext.mainWindowContext)
  .handler(async ({ context }) =>
    readingDataSelectImportResultSchema.parse(await ipcContext.readingData.selectImportFile(context.window)),
  );

export const confirmImport = os
  .input(readingDataSessionInputSchema)
  .handler(async ({ input }) =>
    readingDataRestoreActionResultSchema.parse(await ipcContext.readingData.confirmImport(input.sessionId)),
  );

export const cancelImport = os
  .input(readingDataSessionInputSchema)
  .handler(async ({ input }) =>
    readingDataCancelImportResultSchema.parse(await ipcContext.readingData.cancelImport(input.sessionId)),
  );

export const exportToFile = os
  .use(ipcContext.mainWindowContext)
  .handler(async ({ context }) =>
    readingDataExportFileResultSchema.parse(await ipcContext.readingData.exportToFile(context.window)),
  );
