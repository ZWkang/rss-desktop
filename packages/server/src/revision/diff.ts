import type { EntryRevisionDiff, EntryRevisionDiffSegment } from '@agent-collab/contracts';

import type { EntryRevisionProjection } from './semantic';

type DiffKind = EntryRevisionDiffSegment['kind'];
type DiffOperation = {
  kind: DiffKind;
  token: string;
};

const FIELDS: readonly {
  field: EntryRevisionDiff['field'];
  value: (projection: EntryRevisionProjection) => string;
}[] = [
  { field: 'url', value: (projection) => projection.url ?? '' },
  { field: 'title', value: (projection) => projection.title },
  { field: 'author', value: (projection) => projection.author ?? '' },
  { field: 'summary', value: (projection) => projection.summary ?? '' },
  {
    field: 'published-at',
    value: (projection) => (projection.publishedAtMs === null ? '' : String(projection.publishedAtMs)),
  },
  { field: 'body', value: (projection) => projection.bodyText },
];

export function diffEntryRevisionProjections(
  previous: EntryRevisionProjection,
  current: EntryRevisionProjection,
): EntryRevisionDiff[] {
  const fields: EntryRevisionDiff[] = [];
  for (const descriptor of FIELDS) {
    const before = descriptor.value(previous);
    const after = descriptor.value(current);
    if (before === after) continue;
    fields.push({ field: descriptor.field, segments: diffUnicodeText(before, after) });
  }
  return fields;
}

export function diffUnicodeText(previous: string, current: string): EntryRevisionDiffSegment[] {
  if (previous === current) return previous.length === 0 ? [] : [{ kind: 'equal', text: previous }];
  const before = Array.from(previous);
  const after = Array.from(current);
  const operations = createMyersOperations(before, after);
  const segments: EntryRevisionDiffSegment[] = [];
  for (const operation of operations) {
    const last = segments.at(-1);
    if (last?.kind === operation.kind) {
      last.text += operation.token;
    } else {
      segments.push({ kind: operation.kind, text: operation.token });
    }
  }
  return segments;
}

function createMyersOperations(before: readonly string[], after: readonly string[]): DiffOperation[] {
  const maximumDistance = before.length + after.length;
  const frontier = new Map<number, number>([[1, 0]]);
  const trace: Map<number, number>[] = [];

  for (let distance = 0; distance <= maximumDistance; distance += 1) {
    trace.push(new Map(frontier));
    for (let diagonal = -distance; diagonal <= distance; diagonal += 2) {
      const fromDeletion = frontier.get(diagonal - 1) ?? Number.NEGATIVE_INFINITY;
      const fromInsertion = frontier.get(diagonal + 1) ?? Number.NEGATIVE_INFINITY;
      let x =
        diagonal === -distance || (diagonal !== distance && fromDeletion < fromInsertion)
          ? Math.max(0, fromInsertion)
          : Math.max(0, fromDeletion + 1);
      let y = x - diagonal;
      while (x < before.length && y < after.length && before[x] === after[y]) {
        x += 1;
        y += 1;
      }
      frontier.set(diagonal, x);
      if (x >= before.length && y >= after.length) {
        return backtrackMyers(trace, before, after, distance);
      }
    }
  }

  throw new Error('Unable to construct revision diff');
}

function backtrackMyers(
  trace: readonly Map<number, number>[],
  before: readonly string[],
  after: readonly string[],
  distance: number,
): DiffOperation[] {
  let x = before.length;
  let y = after.length;
  const reversed: DiffOperation[] = [];

  for (let currentDistance = distance; currentDistance > 0; currentDistance -= 1) {
    const frontier = trace[currentDistance]!;
    const diagonal = x - y;
    const fromDeletion = frontier.get(diagonal - 1) ?? Number.NEGATIVE_INFINITY;
    const fromInsertion = frontier.get(diagonal + 1) ?? Number.NEGATIVE_INFINITY;
    const previousDiagonal =
      diagonal === -currentDistance || (diagonal !== currentDistance && fromDeletion < fromInsertion)
        ? diagonal + 1
        : diagonal - 1;
    const previousX = frontier.get(previousDiagonal) ?? 0;
    const previousY = previousX - previousDiagonal;

    while (x > previousX && y > previousY) {
      reversed.push({ kind: 'equal', token: before[x - 1]! });
      x -= 1;
      y -= 1;
    }

    if (x === previousX) {
      reversed.push({ kind: 'insert', token: after[previousY]! });
    } else {
      reversed.push({ kind: 'delete', token: before[previousX]! });
    }
    x = previousX;
    y = previousY;
  }

  while (x > 0 && y > 0) {
    reversed.push({ kind: 'equal', token: before[x - 1]! });
    x -= 1;
    y -= 1;
  }
  while (x > 0) {
    reversed.push({ kind: 'delete', token: before[x - 1]! });
    x -= 1;
  }
  while (y > 0) {
    reversed.push({ kind: 'insert', token: after[y - 1]! });
    y -= 1;
  }

  return reversed.reverse();
}
