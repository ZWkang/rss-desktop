import { registerProcessShutdown, startServer } from './server';

const runningServer = startServer();
registerProcessShutdown(runningServer);
