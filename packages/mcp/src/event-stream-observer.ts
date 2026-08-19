import { isJSONRPCErrorResponse } from '@modelcontextprotocol/server';

export type EventStreamObservation = 'success' | 'json-rpc-error' | 'stream-error' | 'cancelled';

export function observeEventStream(
  response: Response,
  onComplete: (observation: EventStreamObservation) => void,
): Response {
  if (response.body === null) throw new TypeError('Cannot observe an event stream without a body');
  const reader = response.body.getReader();
  const inspector = createEventStreamInspector();
  let completed = false;
  const complete = (observation: EventStreamObservation) => {
    if (completed) return;
    completed = true;
    onComplete(observation);
  };
  const body = new ReadableStream<Uint8Array>({
    pull: async (controller) => {
      try {
        const { done, value } = await reader.read();
        if (done) {
          complete(inspector.finish() ? 'json-rpc-error' : 'success');
          controller.close();
          return;
        }
        if (value !== undefined) {
          inspector.push(value);
          controller.enqueue(value);
        }
      } catch (error) {
        complete('stream-error');
        controller.error(error);
      }
    },
    cancel: (reason) => {
      complete('cancelled');
      return reader.cancel(reason);
    },
  });
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

function createEventStreamInspector(): {
  push: (chunk: Uint8Array) => void;
  finish: () => boolean;
} {
  const decoder = new TextDecoder();
  let pending = '';
  let dataLines: string[] = [];
  let rejected = false;

  const dispatch = () => {
    if (dataLines.length === 0) return;
    const data = dataLines.join('\n');
    dataLines = [];
    try {
      if (isJSONRPCErrorResponse(JSON.parse(data))) rejected = true;
    } catch {
      rejected = true;
    }
  };
  const inspectLine = (line: string) => {
    if (line === '') {
      dispatch();
      return;
    }
    if (!line.startsWith('data:')) return;
    const value = line.slice('data:'.length);
    dataLines.push(value.startsWith(' ') ? value.slice(1) : value);
  };
  const inspectPending = (finished: boolean) => {
    while (pending.length > 0) {
      const lineEnding = pending.search(/[\r\n]/);
      if (lineEnding === -1) break;
      if (!finished && pending[lineEnding] === '\r' && lineEnding === pending.length - 1) break;
      const delimiterLength = pending[lineEnding] === '\r' && pending[lineEnding + 1] === '\n' ? 2 : 1;
      inspectLine(pending.slice(0, lineEnding));
      pending = pending.slice(lineEnding + delimiterLength);
    }
    if (finished && pending.length > 0) {
      inspectLine(pending);
      pending = '';
    }
  };

  return {
    push: (chunk) => {
      pending += decoder.decode(chunk, { stream: true });
      inspectPending(false);
    },
    finish: () => {
      pending += decoder.decode();
      inspectPending(true);
      dispatch();
      return rejected;
    },
  };
}
