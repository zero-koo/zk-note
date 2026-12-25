/**
 * `items` with the one of `id` moved to before the one of `beforeId`, or to
 * the end for `null` or one that is not there. As they are without `id`.
 */
export function reordered<T>(items: T[], idOf: (item: T) => string, id: string, beforeId: string | null): T[] {
  const moving = items.find((item) => idOf(item) === id);
  if (moving === undefined || id === beforeId) return items;
  const rest = items.filter((item) => item !== moving);
  const at = rest.findIndex((item) => idOf(item) === beforeId);
  return at === -1 ? [...rest, moving] : [...rest.slice(0, at), moving, ...rest.slice(at)];
}
