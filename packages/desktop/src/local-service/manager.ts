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
  type BusinessEvent,
  type SidecarReadyEvent,
} from '@agent-collab/contracts';

import { createBusinessEventSseParser } from './business-event-sse-parser';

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
  subscribeBusinessEvents: (listener: (event: BusinessEvent) => void) => () => void;
  stop: () => Promise<void>;
};

type Connection = {
  baseUrl: URL;
  localApiToken: string;
};

type SidecarProcess = ChildProcessByStdio<null, Readable, Readable>;

type EventStreamSession = {
  generation: number;
  controller: AbortController;
  completion: Promise<void>;
};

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
  let eventStream: EventStreamSession | undefined;
  let isStarting = false;
  let isStopping = false;
  let generation = 0;
  const businessEventListeners = new Set<(event: BusinessEvent) => void>();
  const shutdownTimeoutMs = options.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS;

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
      const startGeneration = ++generation;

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
      let lifecycleTerminationExpected = false;
      const collectStderr = (chunk: Buffer): void => {
        stderr += chunk.toString('utf8');
      };
      launchedChild.stderr.on('data', collectStderr);
      launchedChild.on('exit', (exitCode, signal) => {
        if (child === launchedChild) {
          child = undefined;
          connection = undefined;
        }
        if (eventStream?.generation === startGeneration) {
          eventStream.controller.abort();
          eventStream = undefined;
        }
        if (startGeneration !== generation || isStopping || lifecycleTerminationExpected) {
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
        if (isStopping || startGeneration !== generation) {
          isStarting = false;
          return;
        }
        setFailure(error instanceof SidecarStartupFailure ? error.stage : 'startup', error, launchedChild.exitCode);
        isStarting = false;
        lifecycleTerminationExpected = true;
        await terminateSidecar(launchedChild, shutdownTimeoutMs);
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
        if (isStopping || startGeneration !== generation) {
          isStarting = false;
          return;
        }
        setFailure('health', error, launchedChild.exitCode);
        isStarting = false;
        lifecycleTerminationExpected = true;
        await terminateSidecar(launchedChild, shutdownTimeoutMs);
        throw error;
      }

      const eventController = new AbortController();
      let eventStreamFailure: unknown;
      const pendingEventStream = connectBusinessEventStream(pendingConnection, eventController.signal, (event) => {
        for (const listener of Array.from(businessEventListeners)) listener(event);
      });
      const completion = pendingEventStream.completion.catch(async (error: unknown) => {
        if (eventController.signal.aborted || isStopping || startGeneration !== generation) return;
        eventStreamFailure = error;
        lifecycleTerminationExpected = true;
        connection = undefined;
        setFailure('event-stream', error, launchedChild.exitCode);
        eventController.abort();
        try {
          await terminateSidecar(launchedChild, shutdownTimeoutMs);
        } catch (cleanupError) {
          setFailure('event-stream', combineFailures(error, cleanupError), launchedChild.exitCode);
        }
      });
      eventStream = { generation: startGeneration, controller: eventController, completion };
      try {
        await waitForBusinessEventReady(pendingEventStream.ready, options.startupTimeoutMs, () =>
          eventController.abort(),
        );
        await Promise.resolve();
        if (eventStreamFailure !== undefined) throw eventStreamFailure;
      } catch (error) {
        await completion;
        if (isStopping || startGeneration !== generation) {
          isStarting = false;
          return;
        }
        if (eventStreamFailure === undefined) setFailure('event-stream', error, launchedChild.exitCode);
        isStarting = false;
        lifecycleTerminationExpected = true;
        eventController.abort();
        try {
          await terminateSidecar(launchedChild, shutdownTimeoutMs);
        } catch (cleanupError) {
          setFailure('event-stream', combineFailures(error, cleanupError), launchedChild.exitCode);
        }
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
    subscribeBusinessEvents: (listener) => {
      businessEventListeners.add(listener);
      return () => businessEventListeners.delete(listener);
    },
    stop: async (): Promise<void> => {
      const runningChild = child;
      if (runningChild === undefined) {
        return;
      }

      isStopping = true;
      const runningEventStream = eventStream;
      runningEventStream?.controller.abort();
      await terminateSidecar(runningChild, shutdownTimeoutMs);
      await runningEventStream?.completion;
      child = undefined;
      connection = undefined;
      if (eventStream === runningEventStream) eventStream = undefined;
      status = { status: 'starting' };
    },
  };
}

async function authenticatedFetch(connection: Connection, path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('authorization', `Bearer ${connection.localApiToken}`);

  return fetch(new URL(path, connection.baseUrl), { ...init, headers });
}

function connectBusinessEventStream(
  connection: Connection,
  signal: AbortSignal,
  onEvent: (event: BusinessEvent) => void,
): { ready: Promise<void>; completion: Promise<void> } {
  let readySettled = false;
  let resolveReady!: () => void;
  let rejectReady!: (error: unknown) => void;
  const ready = new Promise<void>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  const completion = (async (): Promise<void> => {
    try {
      const response = await authenticatedFetch(connection, '/api/events', { signal });
      if (!response.ok) throw new Error(`Business event stream failed with HTTP ${response.status}`);
      const contentType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
      if (contentType !== 'text/event-stream') {
        throw new Error(`Business event stream must use text/event-stream, received ${String(contentType)}`);
      }
      if (response.body === null) throw new Error('Business event stream response body is missing');

      const parser = createBusinessEventSseParser();
      const reader = response.body.getReader();
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          for (const frame of parser.push(chunk.value)) {
            if (frame.kind === 'stream.ready') {
              if (!readySettled) {
                readySettled = true;
                resolveReady();
              }
            } else {
              onEvent(frame);
            }
          }
        }
        for (const frame of parser.finish()) {
          if (frame.kind === 'stream.ready') {
            if (!readySettled) {
              readySettled = true;
              resolveReady();
            }
          } else {
            onEvent(frame);
          }
        }
      } finally {
        reader.releaseLock();
      }
      throw new Error('Business event stream ended unexpectedly');
    } catch (error) {
      if (!readySettled) {
        readySettled = true;
        rejectReady(error);
      }
      throw error;
    }
  })();
  return { ready, completion };
}

function waitForBusinessEventReady(ready: Promise<void>, timeoutMs: number, onTimeout: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      onTimeout();
      reject(new Error(`Timed out waiting ${timeoutMs}ms for the required business event stream to become ready`));
    }, timeoutMs);
    void ready.then(
      () => {
        clearTimeout(timeout);
        resolve();
      },
      (error: unknown) => {
        clearTimeout(timeout);
        reject(error);
      },
    );
  });
}

function combineFailures(primary: unknown, cleanup: unknown): Error {
  const primaryMessage = primary instanceof Error ? primary.message : String(primary);
  const cleanupMessage = cleanup instanceof Error ? cleanup.message : String(cleanup);
  return new Error(`${primaryMessage}; local sidecar cleanup failed: ${cleanupMessage}`, {
    cause: new AggregateError([primary, cleanup]),
  });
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

async function terminateSidecar(child: SidecarProcess, timeoutMs: number): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exit = waitForExit(child, timeoutMs);
  child.kill('SIGTERM');
  await exit;
}

function waitForExit(child: SidecarProcess, timeoutMs: number): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    let forced = false;
    let forcedTimeout: ReturnType<typeof setTimeout> | undefined;
    const gracefulTimeout = setTimeout(() => {
      forced = true;
      child.kill('SIGKILL');
      forcedTimeout = setTimeout(() => {
        cleanup();
        reject(new Error(`Local sidecar did not exit ${timeoutMs}ms after SIGKILL`));
      }, timeoutMs);
    }, timeoutMs);
    const onExit = (): void => {
      cleanup();
      if (forced) {
        reject(new Error(`Timed out waiting ${timeoutMs}ms for the local sidecar to stop; forced SIGKILL`));
      } else {
        resolve();
      }
    };
    const cleanup = (): void => {
      clearTimeout(gracefulTimeout);
      if (forcedTimeout !== undefined) clearTimeout(forcedTimeout);
      child.off('exit', onExit);
    };
    child.once('exit', onExit);
  });
}
