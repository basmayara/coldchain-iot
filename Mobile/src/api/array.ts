/** Accept a plain array or a DRF paginated `{ results: [...] }`; never return undefined. */
export function asArray<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (value && typeof value === "object") {
    const results = (value as { results?: unknown }).results;
    if (Array.isArray(results)) return results as T[];
  }
  return [];
}
