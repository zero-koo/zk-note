/**
 * A 태스크 is in the answers to several queries, and this device keeps each as
 * it last came. Shown from here, a 태스크 goes by the title in the newest of
 * them, whichever screen it is on (ADR-0026).
 */

import type { Value } from "convex/values";
import type { DeviceCache } from "./device-cache";

/** How the keys of the answers with 태스크 in them start. `overlay.ts` lays edits over the same ones. */
const OF_TASKS = ['["tasks:', '["projects:get",', '["calendar:range",'];

/**
 * `value` is what is kept by `key`, or a list of what is kept by the keys that
 * start so. The same object where every title is the newest already.
 */
export function withNewestTitles<T extends Value>(device: DeviceCache, key: string, value: T): T {
  if (!OF_TASKS.some((start) => key.startsWith(start))) return value;
  const titles = new Map<string, string>();
  const newest = (id: string, title: string) => {
    if (!titles.has(id)) titles.set(id, title);
    return titles.get(id)!;
  };
  for (const answer of device.all(...OF_TASKS)) retitled(answer, newest);
  return retitled(value, newest) as T;
}

function retitled(value: Value, titleOf: (id: string, title: string) => string): Value {
  if (value === null || typeof value !== "object" || value instanceof ArrayBuffer) return value;
  if (Array.isArray(value)) {
    const items = value.map((item) => retitled(item, titleOf));
    return items.some((item, i) => item !== value[i]) ? items : value;
  }
  const record = value as Record<string, Value>;
  const { _id: id, title } = record;
  const isTask = typeof id === "string" && typeof title === "string";
  const fields = Object.entries(record).map(([name, field]): [string, Value] => [
    name,
    isTask && name === "title" ? titleOf(id, title) : retitled(field, titleOf),
  ]);
  return fields.some(([name, field]) => field !== record[name]) ? Object.fromEntries(fields) : value;
}
