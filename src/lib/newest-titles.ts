/**
 * A 태스크 is in the answers to several queries, and this device keeps each as
 * it last came. Shown from here, a 태스크 goes by the title in the newest of
 * them, whichever screen it is on (ADR-0026).
 */

import { getFunctionName } from "convex/server";
import type { Value } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { DeviceCache } from "./device-cache";

/** Not `search.palette`: only its blank search is kept, which finds no 태스크. */
const OF_TASKS = [
  api.tasks.list,
  api.tasks.lookup,
  api.tasks.get,
  api.tasks.forNote,
  api.tasks.trashed,
  api.projects.get,
  api.calendar.range,
].map((query) => getFunctionName(query));
const KEY_STARTS = OF_TASKS.map((name) => `["${name}",`);

/** `value` is an answer to `queryName`, or a list of them. The same object where every title is the newest already. */
export function withNewestTitles<T extends Value>(device: DeviceCache, queryName: string, value: T): T {
  if (!OF_TASKS.includes(queryName)) return value;
  const titles = new Map<string, string>();
  for (const answer of device.all(...KEY_STARTS)) {
    retitled(answer, (id, title) => {
      if (!titles.has(id)) titles.set(id, title);
      return title;
    });
  }
  return retitled(value, (id, title) => titles.get(id) ?? title) as T;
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
