import { os } from '@orpc/server';
import { shell } from 'electron';

import { openExternalLinkInputSchema } from './schemas';

export const openExternalLink = os.input(openExternalLinkInputSchema).handler(async ({ input }): Promise<void> => {
  await shell.openExternal(input.url);
});
