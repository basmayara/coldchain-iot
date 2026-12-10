/**
 * Defensive helpers so `.map()` never runs on `undefined`.
 * The API may return a plain array, a paginated `{ results: [...] }` object,
 * `null` (204 / network error) or something unexpected.
 */
export function asArray<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (value && typeof value === "object") {
    const results = (value as { results?: unknown }).results;
    if (Array.isArray(results)) return results as T[];
  }
  return [];
}

export function totalCount(value: unknown): number {
  if (Array.isArray(value)) return value.length;
  if (value && typeof value === "object") {
    const count = (value as { count?: unknown }).count;
    if (typeof count === "number") return count;
    return asArray(value).length;
  }
  return 0;
}
