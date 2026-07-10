import { os } from '@orpc/server';

import { ipcContext } from '../context';

export const minimizeWindow = os.use(ipcContext.mainWindowContext).handler(({ context }) => {
  context.window.minimize();
});

export const maximizeWindow = os.use(ipcContext.mainWindowContext).handler(({ context }) => {
  if (context.window.isMaximized()) {
    context.window.unmaximize();
    return;
  }

  context.window.maximize();
});

export const closeWindow = os.use(ipcContext.mainWindowContext).handler(({ context }) => {
  context.window.close();
});
