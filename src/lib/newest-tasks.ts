/**
 * A 태스크 is in the answers to several queries, and this device keeps each as
 * it last came. Shown from here, each value of a 태스크 is that of the newest
 * of them to say it, whichever screen it is on (ADR-0026).
 *
 * Its 프로젝트, 번호, 상위, 선행 작업, 중복 원본 and whether it is in the 휴지통 stay as each
 * answer has them: the rest of the answer is made from those.
 */

import { getFunctionName } from "convex/server";
import type { Value } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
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

type Field = keyof Doc<"tasks">;
/** Told by an answer with all of a 태스크, where one that is missing means there is none. */
const OF_WHOLE: Field[] = [
  "title",
  "status",
  "closedAt",
  "closedReason",
  "dueDate",
  "criteria",
  "detail",
  "detailVersion",
  "detailSaveKey",
  "kind",
  "links",
  "tags",
  "updatedAt",
];
/** What `tasks.lookup` tells. */
const OF_LOOKED_UP: Field[] = ["title", "status", "detail", "detailVersion"];
/** Of the status it came with. */
const OF_CLOSING: Field[] = ["closedAt", "closedReason"];

type Task = Record<string, Value | undefined>;

const isTask = (value: Task) => typeof value._id === "string" && typeof value.title === "string";

const isWhole = (task: Task) => "updatedAt" in task;

function namesTold(task: Task): Field[] {
  if (isWhole(task)) return OF_WHOLE;
  if ("detailFolded" in task) return OF_LOOKED_UP;
  return "dueDate" in task ? ["title", "status", "dueDate"] : ["title", "status"];
}

const toldBy = (task: Task): Task => Object.fromEntries(namesTold(task).map((name) => [name, task[name]]));

/** `value` is an answer to `queryName`, or a list of them. The same object where it is the newest already. */
export function withNewestTasks<T extends Value>(device: DeviceCache, queryName: string, value: T): T {
  if (!OF_TASKS.includes(queryName)) return value;
  /** By 태스크. One that is whole takes nothing from older answers. */
  const newest = new Map<string, { told: Task; isWhole: boolean }>();
  for (const answer of device.all(...KEY_STARTS)) {
    eachTask(answer, (task) => {
      const id = task._id as string;
      const newer = newest.get(id);
      if (newer?.isWhole) return task;
      const told = { ...toldBy(task), ...newer?.told };
      if (told.status !== task.status) for (const name of OF_CLOSING) delete told[name];
      newest.set(id, { told, isWhole: isWhole(task) });
      return task;
    });
  }
  return eachTask(value, (task) => {
    const told = newest.get(task._id as string)?.told;
    if (!told) return task;
    const names = namesTold(task).filter((name) => told[name] !== task[name]);
    if (names.length === 0) return task;
    const changed = { ...task };
    for (const name of names) {
      if (told[name] === undefined) delete changed[name];
      else changed[name] = told[name];
    }
    return changed;
  }) as T;
}

/** `value` with what `change` makes of each 태스크 anywhere in it. */
function eachTask(value: Value, change: (task: Task) => Task): Value {
  if (value === null || typeof value !== "object" || value instanceof ArrayBuffer) return value;
  if (Array.isArray(value)) {
    const items = value.map((item) => eachTask(item, change));
    return items.some((item, i) => item !== value[i]) ? items : value;
  }
  const record = value as Record<string, Value>;
  if (isTask(record)) return change(record) as Value;
  const fields = Object.entries(record).map(([name, field]): [string, Value] => [name, eachTask(field, change)]);
  return fields.some(([name, field]) => field !== record[name]) ? Object.fromEntries(fields) : value;
}
