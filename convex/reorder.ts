/**
 * `items` with the one of `id` moved to before the one of `beforeId`, or to
 * the end for `null`. As they are when either is not there: with the one it
 * was to go before taken out meanwhile, there is no telling where it belongs.
 */
export function reordered<T>(items: T[], idOf: (item: T) => string, id: string, beforeId: string | null): T[] {
  const moving = items.find((item) => idOf(item) === id);
  const rest = items.filter((item) => item !== moving);
  const at = beforeId === null ? rest.length : rest.findIndex((item) => idOf(item) === beforeId);
  if (moving === undefined || at === -1) {
    return items;
  }
  return [...rest.slice(0, at), moving, ...rest.slice(at)];
}
