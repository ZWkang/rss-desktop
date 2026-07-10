import { os } from '@orpc/server';
import type { BrowserWindow } from 'electron';

class IPCContext {
  private mainWindow: BrowserWindow | undefined;

  setMainWindow(window: BrowserWindow): void {
    this.mainWindow = window;
  }

  get mainWindowContext() {
    return os.middleware(({ next }) => {
      const window = this.mainWindow;
      if (window === undefined) {
        throw new Error('Main window is not set in IPC context.');
      }

      return next({ context: { window } });
    });
  }
}

export const ipcContext = new IPCContext();
