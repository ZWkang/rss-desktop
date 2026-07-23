export function hasUnsupportedEntryQueryVersion(query: unknown): boolean {
  return (
    typeof query === 'object' &&
    query !== null &&
    !Array.isArray(query) &&
    Object.hasOwn(query, 'queryVersion') &&
    (query as Record<string, unknown>).queryVersion !== 1
  );
}

export function readRequestEntryQuery(body: unknown): unknown {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return undefined;
  return (body as Record<string, unknown>).query;
}
