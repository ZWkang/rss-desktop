import { os } from '@orpc/server';
import type { BrowserWindow } from 'electron';

import type { LocalServiceManager } from '@/local-service/manager';
import type { OpmlFileCoordinator } from '@/opml/file-coordinator';
import type { ReadingDataFileCoordinator } from '@/reading-data/file-coordinator';
import type { RuntimeSettingsManager } from '@/runtime-settings/manager';

export class IPCContext {
  private mainWindow: BrowserWindow | undefined;
  private localServiceManager: LocalServiceManager | undefined;
  private opmlFileCoordinator: OpmlFileCoordinator | undefined;
  private readingDataFileCoordinator: ReadingDataFileCoordinator | undefined;
  private runtimeSettingsManager: RuntimeSettingsManager | undefined;

  setMainWindow(window: BrowserWindow): void {
    this.mainWindow = window;
  }

  setLocalServiceManager(manager: LocalServiceManager): void {
    this.localServiceManager = manager;
  }

  setOpmlFileCoordinator(coordinator: OpmlFileCoordinator): void {
    this.opmlFileCoordinator = coordinator;
  }

  setReadingDataFileCoordinator(coordinator: ReadingDataFileCoordinator): void {
    this.readingDataFileCoordinator = coordinator;
  }

  setRuntimeSettingsManager(manager: RuntimeSettingsManager): void {
    this.runtimeSettingsManager = manager;
  }

  get localService(): LocalServiceManager {
    if (this.localServiceManager === undefined) {
      throw new Error('Local service manager is not set in IPC context.');
    }
    return this.localServiceManager;
  }

  get opml(): OpmlFileCoordinator {
    if (this.opmlFileCoordinator === undefined) {
      throw new Error('OPML file coordinator is not set in IPC context.');
    }
    return this.opmlFileCoordinator;
  }

  get readingData(): ReadingDataFileCoordinator {
    if (this.readingDataFileCoordinator === undefined) {
      throw new Error('Reading data file coordinator is not set in IPC context.');
    }
    return this.readingDataFileCoordinator;
  }

  get runtimeSettings(): RuntimeSettingsManager {
    if (this.runtimeSettingsManager === undefined) {
      throw new Error('Runtime settings manager is not set in IPC context.');
    }
    return this.runtimeSettingsManager;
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
