import { businessEventStreamFrameSchema, type BusinessEventStreamFrame } from '@agent-collab/contracts';

export type BusinessEventSseParser = {
  push: (chunk: Uint8Array) => BusinessEventStreamFrame[];
  finish: () => BusinessEventStreamFrame[];
};

export function createBusinessEventSseParser(): BusinessEventSseParser {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const seenEventIds = new Set<string>();
  let buffered = '';
  let readySeen = false;
  let lastSequence: number | undefined;

  const parseAvailable = (): BusinessEventStreamFrame[] => {
    const frames: BusinessEventStreamFrame[] = [];
    while (true) {
      const match = /\r\n\r\n|\n\n|\r\r/.exec(buffered);
      if (match === null || match.index === undefined) break;
      const block = buffered.slice(0, match.index);
      buffered = buffered.slice(match.index + match[0].length);
      if (block.length === 0) continue;
      frames.push(parseBlock(block));
    }
    return frames;
  };

  const parseBlock = (block: string): BusinessEventStreamFrame => {
    let eventType: string | undefined;
    let id: string | undefined;
    let data: string | undefined;
    for (const line of block.split(/\r\n|\n|\r/)) {
      const separator = line.indexOf(':');
      if (separator < 0) throw new Error(`Invalid SSE field line: ${line}`);
      const field = line.slice(0, separator);
      const rawValue = line.slice(separator + 1);
      const value = rawValue.startsWith(' ') ? rawValue.slice(1) : rawValue;
      switch (field) {
        case 'event':
          if (eventType !== undefined) throw new Error('SSE frame must contain exactly one event line');
          eventType = value;
          break;
        case 'id':
          if (id !== undefined) throw new Error('SSE frame must contain exactly one id line');
          id = value;
          break;
        case 'data':
          if (data !== undefined) throw new Error('SSE frame must contain exactly one data line');
          data = value;
          break;
        default:
          throw new Error(`Unsupported SSE field: ${field}`);
      }
    }
    if (eventType !== 'business-event') throw new Error(`Unexpected SSE event type: ${String(eventType)}`);
    if (id === undefined || id.length === 0) throw new Error('SSE frame is missing a non-empty id');
    if (data === undefined) throw new Error('SSE frame must contain exactly one data line');

    let candidate: unknown;
    try {
      candidate = JSON.parse(data);
    } catch (error) {
      throw new Error('SSE data must be valid JSON', { cause: error });
    }
    const frame = businessEventStreamFrameSchema.parse(candidate);
    if (id !== frame.eventId) throw new Error('SSE id does not match the business event id');
    if (seenEventIds.has(frame.eventId)) throw new Error(`Duplicate business event id: ${frame.eventId}`);

    if (!readySeen) {
      if (frame.kind !== 'stream.ready') throw new Error('The first SSE frame must be stream.ready');
      readySeen = true;
    } else {
      if (frame.kind === 'stream.ready') throw new Error('The stream.ready frame may only be sent once');
      if (lastSequence === undefined || frame.sequence !== lastSequence + 1) {
        throw new Error(
          `Business event sequence must increase by one: expected ${String((lastSequence ?? 0) + 1)}, received ${frame.sequence}`,
        );
      }
    }
    seenEventIds.add(frame.eventId);
    lastSequence = frame.sequence;
    return frame;
  };

  return {
    push: (chunk) => {
      buffered += decoder.decode(chunk, { stream: true });
      return parseAvailable();
    },
    finish: () => {
      buffered += decoder.decode();
      const frames = parseAvailable();
      if (buffered.length > 0) throw new Error('Business event SSE stream ended with a truncated frame');
      if (!readySeen) throw new Error('Business event SSE stream ended before stream.ready');
      return frames;
    },
  };
}
