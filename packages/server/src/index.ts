import type { SidecarFailureEvent, SidecarStartupStage } from '@agent-collab/contracts';

import { loadServerConfig } from './config/env';
import { registerProcessShutdown, ServerStartupError, startServer } from './server';

function reportStartupFailure(stage: SidecarStartupStage, error: unknown): void {
  const event: SidecarFailureEvent = {
    type: 'sidecar-failure',
    protocolVersion: 1,
    stage,
    message: error instanceof Error ? error.message : String(error),
  };
  process.stdout.write(`${JSON.stringify(event)}\n`);
  console.error(error);
  process.exitCode = 1;
}

async function runSidecar(): Promise<void> {
  let config: ReturnType<typeof loadServerConfig>;
  try {
    config = loadServerConfig();
  } catch (error) {
    reportStartupFailure('configuration', error);
    return;
  }

  try {
    const runningServer = await startServer(config);
    registerProcessShutdown(runningServer);
  } catch (error) {
    reportStartupFailure(error instanceof ServerStartupError ? error.stage : 'startup', error);
  }
}

void runSidecar();
