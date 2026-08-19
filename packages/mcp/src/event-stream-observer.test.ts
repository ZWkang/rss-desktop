import { describe, expect, test } from 'bun:test';

import { observeEventStream, type EventStreamObservation } from './event-stream-observer';

describe('MCP event stream observer', () => {
  test('forwards chunks immediately and detects a split JSON-RPC error event', async () => {
    let source!: ReadableStreamDefaultController<Uint8Array>;
    const response = new Response(
      new ReadableStream<Uint8Array>({
        start: (controller) => {
          source = controller;
        },
      }),
      { headers: { 'content-type': 'text/event-stream' } },
    );
    const observations: EventStreamObservation[] = [];
    const observed = observeEventStream(response, (observation) => observations.push(observation));
    const reader = observed.body!.getReader();
    const encoder = new TextEncoder();

    source.enqueue(encoder.encode(': keepalive\n\n'));
    await expect(reader.read()).resolves.toEqual({ done: false, value: encoder.encode(': keepalive\n\n') });
    expect(observations).toEqual([]);

    source.enqueue(encoder.encode('event: message\r\ndata: {"jsonrpc":"2.0","id":"split",'));
    source.enqueue(encoder.encode('"error":{"code":-32601,"message":"missing"}}\r\n\r\n'));
    await reader.read();
    await reader.read();
    expect(observations).toEqual([]);

    source.close();
    while (!(await reader.read()).done) {
      // Drain the forwarded stream without buffering it in the observer.
    }
    expect(observations).toEqual(['json-rpc-error']);
  });

  test('source errors take precedence over an earlier JSON-RPC error event', async () => {
    const encoder = new TextEncoder();
    const sourceError = new Error('source failed after protocol rejection');
    let source!: ReadableStreamDefaultController<Uint8Array>;
    const observations: EventStreamObservation[] = [];
    const observed = observeEventStream(
      new Response(
        new ReadableStream<Uint8Array>({
          start: (controller) => {
            source = controller;
          },
        }),
      ),
      (observation) => observations.push(observation),
    );
    const reader = observed.body!.getReader();

    source.enqueue(
      encoder.encode('data: {"jsonrpc":"2.0","id":"rejected","error":{"code":-32601,"message":"missing"}}\n\n'),
    );
    await reader.read();
    expect(observations).toEqual([]);

    source.error(sourceError);
    await expect(reader.read()).rejects.toBe(sourceError);
    expect(observations).toEqual(['stream-error']);
  });

  test('downstream cancellation takes precedence over an earlier JSON-RPC error event', async () => {
    const encoder = new TextEncoder();
    let source!: ReadableStreamDefaultController<Uint8Array>;
    const observations: EventStreamObservation[] = [];
    const observed = observeEventStream(
      new Response(
        new ReadableStream<Uint8Array>({
          start: (controller) => {
            source = controller;
          },
        }),
      ),
      (observation) => observations.push(observation),
    );
    const reader = observed.body!.getReader();

    source.enqueue(
      encoder.encode('data: {"jsonrpc":"2.0","id":"rejected","error":{"code":-32601,"message":"missing"}}\n\n'),
    );
    await reader.read();
    expect(observations).toEqual([]);

    await reader.cancel('client stopped reading');
    expect(observations).toEqual(['cancelled']);
  });

  test('reports a clean stream only when its source closes', async () => {
    const encoder = new TextEncoder();
    const observations: EventStreamObservation[] = [];
    const observed = observeEventStream(
      new Response(
        new ReadableStream<Uint8Array>({
          start: (controller) => {
            controller.enqueue(encoder.encode('data: {"jsonrpc":"2.0","id":"ok","result":{}}\n\n'));
            controller.close();
          },
        }),
      ),
      (observation) => observations.push(observation),
    );

    expect(await observed.text()).toContain('"result"');
    expect(observations).toEqual(['success']);
  });
});
