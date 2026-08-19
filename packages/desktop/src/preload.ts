import { contextBridge, ipcRenderer } from 'electron';

import { IPC_CHANNELS } from './constants';
import { getTrustedRendererMessageOrigin } from './utils/renderer-origin';

contextBridge.exposeInMainWorld('agentCollab', {
  platform: process.platform,
  subscribeBusinessEvents: (listener: (event: unknown) => void): (() => void) => {
    const registered = (_event: Electron.IpcRendererEvent, payload: unknown): void => listener(payload);
    ipcRenderer.on(IPC_CHANNELS.BUSINESS_EVENT, registered);
    return () => ipcRenderer.off(IPC_CHANNELS.BUSINESS_EVENT, registered);
  },
} satisfies AgentCollabDesktopBridge);

window.addEventListener('message', (event) => {
  const trustedOrigin = getTrustedRendererMessageOrigin(window.location);
  if (event.source !== window || event.origin !== trustedOrigin) {
    return;
  }

  if (event.data?.channel !== IPC_CHANNELS.START_ORPC_SERVER) {
    return;
  }

  if (event.ports.length !== 1) {
    throw new Error(`Expected one MessagePort for oRPC startup, received ${event.ports.length}.`);
  }

  const serverPort = event.ports[0];
  if (serverPort === undefined) {
    throw new Error('The renderer did not provide an oRPC MessagePort.');
  }

  ipcRenderer.postMessage(IPC_CHANNELS.START_ORPC_SERVER, null, [serverPort]);
});
