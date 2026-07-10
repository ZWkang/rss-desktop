import { type ClientContext, createORPCClient } from '@orpc/client';
import { RPCLink } from '@orpc/client/message-port';
import type { RouterClient } from '@orpc/server';

import { IPC_CHANNELS } from '@/constants';
import type { router } from './router';

type RPCClient = RouterClient<typeof router>;

class IPCManager {
  private readonly clientPort: MessagePort;
  private readonly serverPort: MessagePort;
  private readonly rpcLink: RPCLink<ClientContext>;
  private initialized = false;

  readonly client: RPCClient;

  constructor() {
    const { port1: clientPort, port2: serverPort } = new MessageChannel();
    this.clientPort = clientPort;
    this.serverPort = serverPort;
    this.rpcLink = new RPCLink({ port: this.clientPort });
    this.client = createORPCClient(this.rpcLink);
  }

  initialize(): void {
    if (this.initialized) {
      return;
    }

    this.clientPort.start();
    window.postMessage({ channel: IPC_CHANNELS.START_ORPC_SERVER }, window.location.origin, [this.serverPort]);
    this.initialized = true;
  }
}

export const ipc = new IPCManager();
ipc.initialize();
