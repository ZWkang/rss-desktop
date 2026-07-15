import { os } from '@orpc/server';
import type { BrowserWindow } from 'electron';

import type { LocalServiceManager } from '@/local-service/manager';

class IPCContext {
  private mainWindow: BrowserWindow | undefined;
  private localServiceManager: LocalServiceManager | undefined;

  setMainWindow(window: BrowserWindow): void {
    this.mainWindow = window;
  }

  setLocalServiceManager(manager: LocalServiceManager): void {
    this.localServiceManager = manager;
  }

  get localService(): LocalServiceManager {
    if (this.localServiceManager === undefined) {
      throw new Error('Local service manager is not set in IPC context.');
    }
    return this.localServiceManager;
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
