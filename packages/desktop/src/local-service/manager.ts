import { accessSync, constants } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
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

type StartupDeadline = {
  expiresAtMs: number;
  timeoutMs: number;
};

type StartupSession = {
  generation: number;
  controller: AbortController;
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
  let startupSession: StartupSession | undefined;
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
      const startupDeadline = createStartupDeadline(options.startupTimeoutMs);
      const currentStartupSession: StartupSession = {
        generation: startGeneration,
        controller: new AbortController(),
      };
      startupSession = currentStartupSession;
      const finishStartupSession = (): void => {
        if (startupSession?.generation === startGeneration) startupSession = undefined;
      };

      try {
        accessSync(options.runtimePath, constants.X_OK);
        accessSync(options.entrypointPath, constants.R_OK);
      } catch (error) {
        setFailure('resolve-executable', error, null);
        isStarting = false;
        finishStartupSession();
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
        finishStartupSession();
        launchedChild.kill('SIGTERM');
        throw error;
      }
      options.onProcessStarted?.(launchedChild.pid);
      let stderr = '';
      let lifecycleTerminationExpected = false;
      const requestedTerminationSignals = new Set<NodeJS.Signals>();
      const terminateLaunchedSidecar = (): Promise<void> =>
        terminateSidecar(launchedChild, shutdownTimeoutMs, (signal) => requestedTerminationSignals.add(signal));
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
        if (startGeneration !== generation || isStopping) {
          return;
        }
        const matchesRequestedTermination =
          lifecycleTerminationExpected &&
          ((signal !== null && requestedTerminationSignals.has(signal)) ||
            (signal === null && exitCode === 0 && requestedTerminationSignals.size > 0));
        if (matchesRequestedTermination) return;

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
        readyEvent = await waitForReadyEvent(launchedChild, startupDeadline, currentStartupSession.controller.signal);
      } catch (error) {
        finishStartupSession();
        if (isStopping || startGeneration !== generation) {
          isStarting = false;
          return;
        }
        setFailure(error instanceof SidecarStartupFailure ? error.stage : 'startup', error, launchedChild.exitCode);
        isStarting = false;
        lifecycleTerminationExpected = true;
        await terminateLaunchedSidecar();
        throw error;
      }

      const pendingConnection: Connection = {
        baseUrl: new URL(`http://${readyEvent.host}:${readyEvent.port}`),
        localApiToken,
      };

      try {
        await checkHealthWithinStartupDeadline(
          pendingConnection,
          startupDeadline,
          currentStartupSession.controller.signal,
        );
      } catch (error) {
        finishStartupSession();
        if (isStopping || startGeneration !== generation) {
          isStarting = false;
          return;
        }
        setFailure('health', error, launchedChild.exitCode);
        isStarting = false;
        lifecycleTerminationExpected = true;
        await terminateLaunchedSidecar();
        throw error;
      }

      const eventController = new AbortController();
      let eventStreamFailure: unknown;
      const pendingEventStream = connectBusinessEventStream(pendingConnection, eventController.signal, (event) => {
        for (const listener of Array.from(businessEventListeners)) listener(event);
      });
      const completion = pendingEventStream.completion.catch(async (error: unknown) => {
        if (eventController.signal.aborted || isStopping || startGeneration !== generation) return;
        if (launchedChild.exitCode !== null || launchedChild.signalCode !== null) return;
        eventStreamFailure = error;
        lifecycleTerminationExpected = true;
        connection = undefined;
        setFailure('event-stream', error, launchedChild.exitCode);
        eventController.abort();
        try {
          await terminateLaunchedSidecar();
        } catch (cleanupError) {
          setFailure('event-stream', combineFailures(error, cleanupError), launchedChild.exitCode);
        }
      });
      eventStream = { generation: startGeneration, controller: eventController, completion };
      try {
        await waitForBusinessEventReady(pendingEventStream.ready, startupDeadline, () => eventController.abort());
        await Promise.resolve();
        if (eventStreamFailure !== undefined) throw eventStreamFailure;
      } catch (error) {
        await completion;
        finishStartupSession();
        if (isStopping || startGeneration !== generation) {
          isStarting = false;
          return;
        }
        if (eventStreamFailure === undefined) setFailure('event-stream', error, launchedChild.exitCode);
        isStarting = false;
        lifecycleTerminationExpected = true;
        eventController.abort();
        try {
          await terminateLaunchedSidecar();
        } catch (cleanupError) {
          setFailure('event-stream', combineFailures(error, cleanupError), launchedChild.exitCode);
        }
        throw error;
      }

      connection = pendingConnection;
      isStarting = false;
      finishStartupSession();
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
      const pendingStartupSession = startupSession;
      pendingStartupSession?.controller.abort();
      const runningEventStream = eventStream;
      runningEventStream?.controller.abort();
      await terminateSidecar(runningChild, shutdownTimeoutMs);
      await runningEventStream?.completion;
      child = undefined;
      connection = undefined;
      if (eventStream === runningEventStream) eventStream = undefined;
      if (startupSession === pendingStartupSession) startupSession = undefined;
      status = { status: 'starting' };
    },
  };
}

async function authenticatedFetch(connection: Connection, path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('authorization', `Bearer ${connection.localApiToken}`);

  return fetch(new URL(path, connection.baseUrl), { ...init, headers });
}

function createStartupDeadline(timeoutMs: number): StartupDeadline {
  return {
    expiresAtMs: performance.now() + timeoutMs,
    timeoutMs,
  };
}

function remainingStartupBudget(deadline: StartupDeadline, description: string): number {
  const remainingMs = Math.ceil(deadline.expiresAtMs - performance.now());
  if (remainingMs <= 0) throw createStartupTimeoutError(deadline, description);
  return remainingMs;
}

function createStartupTimeoutError(deadline: StartupDeadline, description: string, cause?: unknown): Error {
  const message = `Timed out waiting ${deadline.timeoutMs}ms for ${description}`;
  return cause === undefined ? new Error(message) : new Error(message, { cause });
}

async function checkHealthWithinStartupDeadline(
  connection: Connection,
  deadline: StartupDeadline,
  startupSignal: AbortSignal,
): Promise<void> {
  const description = 'the local sidecar health check to complete';
  const remainingMs = remainingStartupBudget(deadline, description);
  const controller = new AbortController();
  let timedOut = false;
  const cancelForStartup = (): void => controller.abort(startupSignal.reason);
  if (startupSignal.aborted) cancelForStartup();
  else startupSignal.addEventListener('abort', cancelForStartup, { once: true });
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, remainingMs);

  try {
    const response = await authenticatedFetch(connection, '/api/health', { signal: controller.signal });
    const body: unknown = await response.json();
    healthResponseSchema.parse(body);
    if (!response.ok) {
      throw new Error(`Local sidecar health check failed with HTTP ${response.status}`);
    }
  } catch (error) {
    if (timedOut) throw createStartupTimeoutError(deadline, description, error);
    throw error;
  } finally {
    clearTimeout(timeout);
    startupSignal.removeEventListener('abort', cancelForStartup);
  }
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

function waitForBusinessEventReady(
  ready: Promise<void>,
  deadline: StartupDeadline,
  onTimeout: () => void,
): Promise<void> {
  const description = 'the required business event stream to become ready';
  let remainingMs: number;
  try {
    remainingMs = remainingStartupBudget(deadline, description);
  } catch (error) {
    onTimeout();
    void ready.catch(() => undefined);
    return Promise.reject(error);
  }

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      onTimeout();
      reject(createStartupTimeoutError(deadline, description));
    }, remainingMs);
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

function waitForReadyEvent(
  child: SidecarProcess,
  deadline: StartupDeadline,
  startupSignal: AbortSignal,
): Promise<SidecarReadyEvent> {
  const description = 'the local sidecar to become ready';
  const remainingMs = remainingStartupBudget(deadline, description);
  return new Promise((resolve, reject) => {
    let stdoutBuffer = '';
    const timeout = setTimeout(() => {
      cleanup();
      reject(createStartupTimeoutError(deadline, description));
    }, remainingMs);

    const onError = (error: Error): void => {
      cleanup();
      reject(error);
    };
    const onAbort = (): void => {
      cleanup();
      reject(startupSignal.reason ?? new Error('Local sidecar startup was cancelled'));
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
      startupSignal.removeEventListener('abort', onAbort);
    };

    if (startupSignal.aborted) {
      onAbort();
      return;
    }
    child.on('error', onError);
    child.on('exit', onExit);
    child.stdout.on('data', onData);
    startupSignal.addEventListener('abort', onAbort, { once: true });
  });
}

async function terminateSidecar(
  child: SidecarProcess,
  timeoutMs: number,
  onSignal?: (signal: NodeJS.Signals) => void,
): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exit = waitForExit(child, timeoutMs, onSignal);
  onSignal?.('SIGTERM');
  child.kill('SIGTERM');
  await exit;
}

function waitForExit(
  child: SidecarProcess,
  timeoutMs: number,
  onSignal?: (signal: NodeJS.Signals) => void,
): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    let forced = false;
    let forcedTimeout: ReturnType<typeof setTimeout> | undefined;
    const gracefulTimeout = setTimeout(() => {
      forced = true;
      onSignal?.('SIGKILL');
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
