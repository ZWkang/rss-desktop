import { businessEventStreamFrameSchema, type BusinessEventStreamFrame } from '@agent-collab/contracts';
import { Hono } from 'hono';
import { streamSSE, type SSEStreamingApi } from 'hono/streaming';

import type { BusinessEventBus } from '../events/business-event-bus';
import type { AppBindings } from '../types';

export function createBusinessEventRoutes(eventBus: BusinessEventBus): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();

  routes.get('/', (context) =>
    streamSSE(context, async (stream) => {
      let unsubscribe = (): void => {};
      let settled = false;
      let resolveClosed!: () => void;
      let rejectClosed!: (error: unknown) => void;
      const closed = new Promise<void>((resolve, reject) => {
        resolveClosed = resolve;
        rejectClosed = reject;
      });
      const settle = (error?: unknown): void => {
        if (settled) return;
        settled = true;
        unsubscribe();
        if (error === undefined) resolveClosed();
        else rejectClosed(error);
      };

      stream.onAbort(() => settle());
      const ready = eventBus.createReadyFrame();
      let writes = writeFrame(stream, ready);
      unsubscribe = eventBus.subscribe((event) => {
        writes = writes.then(() => writeFrame(stream, event));
        void writes.catch(settle);
      }, settle);
      void writes.catch(settle);

      try {
        await closed;
      } finally {
        unsubscribe();
      }
    }),
  );

  return routes;
}

function writeFrame(stream: SSEStreamingApi, candidate: BusinessEventStreamFrame): Promise<void> {
  const frame = businessEventStreamFrameSchema.parse(candidate);
  return stream.writeSSE({
    event: 'business-event',
    id: frame.eventId,
    data: JSON.stringify(frame),
  });
}
