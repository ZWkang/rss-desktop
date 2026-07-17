import {
  folderListActionResultSchema,
  opmlCancelImportResultSchema,
  opmlExportFileResultSchema,
  opmlImportActionResultSchema,
  opmlSelectImportResultSchema,
} from '@agent-collab/contracts';
import { os } from '@orpc/server';

import { ipcContext } from '../context';
import { opmlSessionInputSchema } from './schemas';

export const selectImportFile = os
  .use(ipcContext.mainWindowContext)
  .handler(async ({ context }) =>
    opmlSelectImportResultSchema.parse(await ipcContext.opml.selectImportFile(context.window)),
  );

export const confirmImport = os
  .input(opmlSessionInputSchema)
  .handler(async ({ input }) =>
    opmlImportActionResultSchema.parse(await ipcContext.opml.confirmImport(input.sessionId)),
  );

export const cancelImport = os
  .input(opmlSessionInputSchema)
  .handler(async ({ input }) =>
    opmlCancelImportResultSchema.parse(await ipcContext.opml.cancelImport(input.sessionId)),
  );

export const exportToFile = os
  .use(ipcContext.mainWindowContext)
  .handler(async ({ context }) => opmlExportFileResultSchema.parse(await ipcContext.opml.exportToFile(context.window)));

export const listFolders = os.handler(async () =>
  folderListActionResultSchema.parse(await ipcContext.opml.listFolders()),
);
