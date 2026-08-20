import { createRequire } from 'node:module';
import { promises as fileSystem } from 'node:fs';
import path from 'node:path';

import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  powerSaveBlocker,
  protocol,
  shell,
  type MenuItemConstructorOptions,
} from 'electron';
import { ipcMain } from 'electron/main';
import { installExtension, REACT_DEVELOPER_TOOLS } from 'electron-devtools-installer';

import { IPC_CHANNELS, inDevelopment, PRODUCT_NAME } from './constants';
import { ipcContext } from './ipc/context';
import { rpcHandler } from './ipc/handler';
import { createLocalServiceManager, type LocalServiceManager } from './local-service/manager';
import { forwardBusinessEventsToWindow } from './local-service/business-event-forwarder';
import { resolveLocalSidecarPaths } from './local-service/path';
import { createMediaProtocolHandler, MEDIA_PROTOCOL_SCHEME } from './media/protocol';
import { createOpmlFileCoordinator } from './opml/file-coordinator';
import { createReadingDataFileCoordinator } from './reading-data/file-coordinator';
import { createRuntimeSettingsManager, type RuntimeSettingsManager } from './runtime-settings/manager';
import { createRuntimeSettingsStore } from './runtime-settings/store';
import { getBasePath } from './utils/path';

const requireFromMain = createRequire(path.join(getBasePath(), 'main.js'));
const isSquirrelStartup =
  process.platform === 'win32' ? (requireFromMain('electron-squirrel-startup') as boolean) : false;

if (isSquirrelStartup) {
  app.quit();
}

app.setName(PRODUCT_NAME);
protocol.registerSchemesAsPrivileged([
  { scheme: MEDIA_PROTOCOL_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

let localServiceManager: LocalServiceManager | undefined;
let runtimeSettingsManager: RuntimeSettingsManager | undefined;
let shutdownStarted = false;

function createWindow(): BrowserWindow {
  const basePath = getBasePath();
  const mainWindow = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 920,
    minHeight: 600,
    backgroundColor: '#faf9f5',
    frame: process.platform === 'darwin',
    show: false,
    webPreferences: {
      devTools: inDevelopment,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      preload: path.join(basePath, 'preload.js'),
      sandbox: true,
    },
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : undefined,
    trafficLightPosition: process.platform === 'darwin' ? { x: 14, y: 12 } : undefined,
  });
  ipcContext.setMainWindow(mainWindow);
  if (localServiceManager === undefined) throw new Error('Local service manager is not available');
  forwardBusinessEventsToWindow(localServiceManager, {
    send: (channel, event) => mainWindow.webContents.send(channel, event),
    onClosed: (listener) => mainWindow.once('closed', listener),
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url).catch((error: unknown) => {
      console.error('无法打开外部链接：', error);
    });
    return { action: 'deny' };
  });

  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    void mainWindow.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  } else {
    void mainWindow.loadFile(path.join(basePath, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`));
  }

  return mainWindow;
}

async function installDevelopmentExtensions(): Promise<void> {
  try {
    const result = await installExtension(REACT_DEVELOPER_TOOLS);
    console.info(`已安装开发扩展：${result.name}`);
  } catch (error) {
    console.error('安装 React 开发扩展失败：', error);
  }
}

function setupApplicationMenu(): void {
  const appMenu: MenuItemConstructorOptions[] =
    process.platform === 'darwin'
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' },
              { type: 'separator' },
              { role: 'services' },
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { role: 'quit' },
            ],
          },
        ]
      : [];
  const developmentViewItems: MenuItemConstructorOptions[] = inDevelopment
    ? [{ role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' }, { type: 'separator' }]
    : [];
  const template: MenuItemConstructorOptions[] = [
    ...appMenu,
    {
      label: '文件',
      submenu: [process.platform === 'darwin' ? { role: 'close' } : { role: 'quit' }],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: '视图',
      submenu: [
        ...developmentViewItems,
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: '窗口',
      submenu: [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'close' }],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function setupORPC(): void {
  ipcMain.on(IPC_CHANNELS.START_ORPC_SERVER, (event) => {
    if (event.ports.length !== 1) {
      throw new Error(`Expected one MessagePort, received ${event.ports.length}.`);
    }

    const serverPort = event.ports[0];
    if (serverPort === undefined) {
      throw new Error('The oRPC MessagePort was not provided.');
    }

    serverPort.start();
    rpcHandler.upgrade(serverPort);
  });
}

async function disposeRuntimeOwners(): Promise<void> {
  const failures: unknown[] = [];
  try {
    await runtimeSettingsManager?.dispose();
  } catch (error) {
    failures.push(error);
  }
  try {
    await localServiceManager?.stop();
  } catch (error) {
    failures.push(error);
  }
  if (failures.length > 0) {
    throw new AggregateError(failures, '应用运行时资源关闭失败');
  }
}

void app.whenReady().then(async () => {
  try {
    setupORPC();
    setupApplicationMenu();
    if (inDevelopment) {
      await installDevelopmentExtensions();
    }
    runtimeSettingsManager = createRuntimeSettingsManager({
      store: createRuntimeSettingsStore({
        filePath: path.join(app.getPath('userData'), 'runtime-settings.json'),
        fileSystem: {
          open: (filePath, flags) => fileSystem.open(filePath, flags),
          readFile: (filePath, encoding) => fileSystem.readFile(filePath, encoding),
          rename: (oldPath, newPath) => fileSystem.rename(oldPath, newPath),
          unlink: (filePath) => fileSystem.unlink(filePath),
        },
      }),
      powerSaveBlocker,
    });
    await runtimeSettingsManager.initialize();
    ipcContext.setRuntimeSettingsManager(runtimeSettingsManager);
    localServiceManager = createLocalServiceManager({
      ...resolveLocalSidecarPaths({
        isPackaged: app.isPackaged,
        resourcesPath: process.resourcesPath,
        desktopPackagePath: app.getAppPath(),
      }),
      databasePath: path.join(app.getPath('userData'), 'agent-collab.sqlite'),
      mediaCachePath: path.join(app.getPath('userData'), 'media-cache'),
      startupTimeoutMs: 10_000,
    });
    ipcContext.setLocalServiceManager(localServiceManager);
    ipcContext.setOpmlFileCoordinator(
      createOpmlFileCoordinator({
        dialog: {
          showOpenDialog: (window, options) => dialog.showOpenDialog(window, options),
          showSaveDialog: (window, options) => dialog.showSaveDialog(window, options),
        },
        fileSystem: {
          open: (filePath, flags) => fileSystem.open(filePath, flags),
          readFile: (filePath) => fileSystem.readFile(filePath),
          rename: (oldPath, newPath) => fileSystem.rename(oldPath, newPath),
          unlink: (filePath) => fileSystem.unlink(filePath),
        },
        localService: localServiceManager,
      }),
    );
    ipcContext.setReadingDataFileCoordinator(
      createReadingDataFileCoordinator({
        dialog: {
          showOpenDialog: (window, options) => dialog.showOpenDialog(window, options),
          showSaveDialog: (window, options) => dialog.showSaveDialog(window, options),
        },
        fileSystem: {
          open: (filePath, flags) => fileSystem.open(filePath, flags),
          readFile: (filePath) => fileSystem.readFile(filePath),
          rename: (oldPath, newPath) => fileSystem.rename(oldPath, newPath),
          unlink: (filePath) => fileSystem.unlink(filePath),
        },
        localService: localServiceManager,
      }),
    );
    await protocol.handle(
      MEDIA_PROTOCOL_SCHEME,
      createMediaProtocolHandler(() => {
        if (localServiceManager === undefined) throw new Error('Local service manager is not available');
        return localServiceManager;
      }),
    );
    createWindow();
    void localServiceManager.start().catch((error: unknown) => {
      console.error('本地服务启动失败：', error);
    });
  } catch (initializationError) {
    let reportedError: unknown = initializationError;
    try {
      await disposeRuntimeOwners();
    } catch (cleanupError) {
      reportedError = new AggregateError([initializationError, cleanupError], '应用初始化与资源清理均失败');
    }
    console.error('应用初始化失败：', reportedError);
    app.exit(1);
  }
});

app.on('before-quit', (event) => {
  if ((localServiceManager === undefined && runtimeSettingsManager === undefined) || shutdownStarted) {
    return;
  }

  event.preventDefault();
  shutdownStarted = true;
  void disposeRuntimeOwners()
    .then(() => app.quit())
    .catch((error: unknown) => {
      console.error('应用运行时资源关闭失败：', error);
      app.exit(1);
    });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});
