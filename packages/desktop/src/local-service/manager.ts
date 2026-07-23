import { accessSync, constants } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import type { Readable } from 'node:stream';

import {
  healthResponseSchema,
  sidecarFailureEventSchema,
  sidecarReadyEventSchema,
  type LocalServiceError,
  type LocalServiceStatus,
  type SidecarReadyEvent,
} from '@agent-collab/contracts';

export type CreateLocalServiceManagerOptions = {
  runtimePath: string;
  entrypointPath: string;
  databasePath: string;
  mediaCachePath: string;
  startupTimeoutMs: number;
  shutdownTimeoutMs?: number;
  onProcessStarted?: (pid: number) => void;
};

export type LocalServiceManager = {
  getStatus: () => LocalServiceStatus;
  start: () => Promise<void>;
  request: (path: string, init?: RequestInit) => Promise<Response>;
  stop: () => Promise<void>;
};

type Connection = {
  baseUrl: URL;
  localApiToken: string;
};

type SidecarProcess = ChildProcessByStdio<null, Readable, Readable>;

const DEFAULT_SHUTDOWN_TIMEOUT_MS = 5_000;

class SidecarStartupFailure extends Error {
  constructor(
    readonly stage: LocalServiceError['stage'],
    message: string,
  ) {
    super(message);
    this.name = 'SidecarStartupFailure';
  }
}

export function createLocalServiceManager(options: CreateLocalServiceManagerOptions): LocalServiceManager {
  let status: LocalServiceStatus = { status: 'starting' };
  let child: SidecarProcess | undefined;
  let connection: Connection | undefined;
  let isStarting = false;
  let isStopping = false;

  const setFailure = (stage: LocalServiceError['stage'], error: unknown, exitCode: number | null): void => {
    status = {
      status: isStarting ? 'failed' : 'interrupted',
      error: {
        stage,
        message: error instanceof Error ? error.message : String(error),
        exitCode,
      },
    };
  };

  return {
    getStatus: () => status,
    start: async (): Promise<void> => {
      if (child !== undefined) {
        throw new Error('The local sidecar has already been started');
      }

      status = { status: 'starting' };
      isStarting = true;
      isStopping = false;

      try {
        accessSync(options.runtimePath, constants.X_OK);
        accessSync(options.entrypointPath, constants.R_OK);
      } catch (error) {
        setFailure('resolve-executable', error, null);
        isStarting = false;
        throw error;
      }

      const localApiToken = randomBytes(32).toString('base64url');
      const launchedChild = spawn(options.runtimePath, [options.entrypointPath], {
        env: {
          ...process.env,
          DATABASE_PATH: options.databasePath,
          MEDIA_CACHE_PATH: options.mediaCachePath,
          SEARCH_RESOURCES_PATH: resolve(dirname(options.entrypointPath), 'search-resources'),
          LOCAL_API_TOKEN: localApiToken,
          NODE_ENV: 'production',
          SERVER_HOST: '127.0.0.1',
          SERVER_PORT: '0',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      child = launchedChild;
      if (launchedChild.pid === undefined) {
        const error = new Error('The local sidecar process did not report a process id');
        setFailure('spawn', error, launchedChild.exitCode);
        isStarting = false;
        launchedChild.kill('SIGTERM');
        throw error;
      }
      options.onProcessStarted?.(launchedChild.pid);
      let stderr = '';
      let startupTerminationExpected = false;
      const collectStderr = (chunk: Buffer): void => {
        stderr += chunk.toString('utf8');
      };
      launchedChild.stderr.on('data', collectStderr);
      launchedChild.on('exit', (exitCode, signal) => {
        child = undefined;
        connection = undefined;
        if (isStopping || startupTerminationExpected) {
          return;
        }

        setFailure(
          isStarting ? 'startup' : 'runtime',
          new Error(
            `Local sidecar exited (code=${String(exitCode)}, signal=${String(signal)})${
              stderr.length > 0 ? `: ${stderr.trim()}` : ''
            }`,
          ),
          exitCode,
        );
      });

      let readyEvent: SidecarReadyEvent;
      try {
        readyEvent = await waitForReadyEvent(launchedChild, options.startupTimeoutMs);
      } catch (error) {
        setFailure(error instanceof SidecarStartupFailure ? error.stage : 'startup', error, launchedChild.exitCode);
        isStarting = false;
        startupTerminationExpected = true;
        launchedChild.kill('SIGTERM');
        throw error;
      }

      const pendingConnection: Connection = {
        baseUrl: new URL(`http://${readyEvent.host}:${readyEvent.port}`),
        localApiToken,
      };

      try {
        const response = await authenticatedFetch(pendingConnection, '/api/health');
        const body: unknown = await response.json();
        healthResponseSchema.parse(body);
        if (!response.ok) {
          throw new Error(`Local sidecar health check failed with HTTP ${response.status}`);
        }
      } catch (error) {
        setFailure('health', error, launchedChild.exitCode);
        isStarting = false;
        startupTerminationExpected = true;
        launchedChild.kill('SIGTERM');
        throw error;
      }

      connection = pendingConnection;
      isStarting = false;
      status = { status: 'ready' };
      launchedChild.stderr.off('data', collectStderr);
      launchedChild.stdout.pipe(process.stdout);
      launchedChild.stderr.pipe(process.stderr);
    },
    request: async (path, init): Promise<Response> => {
      if (connection === undefined || status.status !== 'ready') {
        throw new Error(`The local service is not ready (status=${status.status})`);
      }

      return authenticatedFetch(connection, path, init);
    },
    stop: async (): Promise<void> => {
      const runningChild = child;
      if (runningChild === undefined) {
        return;
      }

      isStopping = true;
      runningChild.kill('SIGTERM');
      await waitForExit(runningChild, options.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS);
      child = undefined;
      connection = undefined;
    },
  };
}

async function authenticatedFetch(connection: Connection, path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('authorization', `Bearer ${connection.localApiToken}`);

  return fetch(new URL(path, connection.baseUrl), { ...init, headers });
}

function waitForReadyEvent(child: SidecarProcess, startupTimeoutMs: number): Promise<SidecarReadyEvent> {
  return new Promise((resolve, reject) => {
    let stdoutBuffer = '';
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting ${startupTimeoutMs}ms for the local sidecar to become ready`));
    }, startupTimeoutMs);

    const onError = (error: Error): void => {
      cleanup();
      reject(error);
    };
    const onExit = (code: number | null, signal: NodeJS.Signals | null): void => {
      cleanup();
      reject(new Error(`Local sidecar exited before ready (code=${String(code)}, signal=${String(signal)})`));
    };
    const onData = (chunk: Buffer): void => {
      stdoutBuffer += chunk.toString('utf8');
      const lines = stdoutBuffer.split('\n');
      stdoutBuffer = lines.pop() ?? '';

      for (const line of lines) {
        if (line.length === 0) {
          continue;
        }

        let candidate: unknown;
        try {
          candidate = JSON.parse(line);
        } catch {
          continue;
        }

        const parsed = sidecarReadyEventSchema.safeParse(candidate);
        if (parsed.success) {
          cleanup();
          resolve(parsed.data);
          return;
        }

        const failure = sidecarFailureEventSchema.safeParse(candidate);
        if (failure.success) {
          cleanup();
          reject(new SidecarStartupFailure(failure.data.stage, failure.data.message));
          return;
        }
      }
    };
    const cleanup = (): void => {
      clearTimeout(timeout);
      child.off('error', onError);
      child.off('exit', onExit);
      child.stdout.off('data', onData);
    };

    child.on('error', onError);
    child.on('exit', onExit);
    child.stdout.on('data', onData);
  });
}

function waitForExit(child: SidecarProcess, timeoutMs: number): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`Timed out waiting ${timeoutMs}ms for the local sidecar to stop`));
    }, timeoutMs);
    child.once('exit', () => {
      clearTimeout(timeout);
      resolve();
    });
  });
}
