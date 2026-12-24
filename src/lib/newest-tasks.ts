/**
 * A 태스크 is in the answers to several queries, and this device keeps each as
 * it last came. Shown from here, each value of a 태스크 is that of the newest
 * of them to say it, whichever screen it is on (ADR-0026).
 *
 * Its 프로젝트, 번호, 상위, 선행 작업, 중복 원본 and whether it is in the 휴지통 stay as each
 * answer has them: the rest of the answer is made from those. The 캘린더 alone
 * takes in the 태스크 a newer 기한 brings to its days.
 */

import { getFunctionName, type FunctionReturnType } from "convex/server";
import type { Value } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { askedBy, cacheKey, cacheKeyStart } from "./cache-key";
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
];
const KEY_STARTS = OF_TASKS.map(cacheKeyStart);

const RANGE = getFunctionName(api.calendar.range);
const WHOLE_LIST = cacheKey(api.tasks.list, {});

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

type Answer = ReturnType<DeviceCache["all"]>[number];

interface Known {
  told: Task;
  /** Its answer had all of it, so it takes nothing from older ones. */
  isWhole: boolean;
  isTrashed: boolean;
  /** Where its 기한 is from: the place of that answer, the newest being 0, and the 프로젝트 it was in there. */
  due?: { from: number; projectId: Value | undefined };
}

/**
 * Reads what this device keeps under a key, with the newest it has of each
 * 태스크. The same object where it is that already. Not to be kept: it knows
 * of what was there when it was first asked for a 태스크.
 */
export function newestAnswers(device: DeviceCache): (key: string) => Value | undefined {
  let read: { answers: Answer[]; newest: Map<string, Known> } | undefined;
  return (key) => {
    const value = device.get(key);
    if (value === undefined || !KEY_STARTS.some((start) => key.startsWith(start))) return value;
    if (read === undefined) {
      const answers = device.all(...KEY_STARTS);
      read = { answers, newest: newestOf(answers) };
    }
    const { answers, newest } = read;
    const shown = eachTask(value, (task) => {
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
    });
    return askedBy(key).queryName === RANGE ? withMoved(shown as Range, key, answers, newest) : shown;
  };
}

/** By 태스크. `answers` are the newest first. */
function newestOf(answers: Answer[]): Map<string, Known> {
  const newest = new Map<string, Known>();
  for (const [from, answer] of answers.entries()) {
    eachTask(answer.value, (task) => {
      const id = task._id as string;
      const newer = newest.get(id);
      if (newer?.isWhole) return task;
      const told = { ...toldBy(task), ...newer?.told };
      if (told.status !== task.status) for (const name of OF_CLOSING) delete told[name];
      newest.set(id, {
        told,
        isWhole: isWhole(task),
        isTrashed: newer?.isTrashed ?? (task.deletedAt !== undefined || task.deleted === true),
        due: newer?.due ?? ("dueDate" in told ? { from, projectId: projectIn(answer.value, task) } : undefined),
      });
      return task;
    });
  }
  return newest;
}

/** The 프로젝트 `task` is in, its own or the one it follows, as `answer` says. */
function projectIn(answer: Value, task: Task): Value | undefined {
  const { project, followedProject } = answer as Record<string, { _id: string } | null | undefined>;
  return task.projectId ?? task.followedProjectId ?? (project ?? followedProject)?._id;
}

type Range = FunctionReturnType<typeof api.calendar.range>;
type Due = Range["tasks"][number];

/** `range` with the 태스크 whose 기한 has come into it since, and without those whose 기한 has left it. */
function withMoved(range: Range, key: string, answers: Answer[], newest: Map<string, Known>): Range {
  const { from, to } = askedBy(key).args as { from: string; to: string };
  const isIn = ({ dueDate }: { dueDate?: Value }) => typeof dueDate === "string" && dueDate >= from && dueDate <= to;
  const place = answers.findIndex((answer) => answer.key === key);
  const listPlace = answers.findIndex((answer) => answer.key === WHOLE_LIST);
  const listed = new Set(((answers[listPlace]?.value ?? []) as Task[]).map(({ _id }) => _id as string));
  const here = new Set<string>(range.tasks.map(({ _id }) => _id));
  const joined = [...newest].flatMap(([_id, { told, isTrashed, due }]): Due[] => {
    if (here.has(_id) || isTrashed || due === undefined || due.from >= place || !isIn(told)) return [];
    // One the whole list has lost since may be in the 휴지통.
    if (listPlace !== -1 && listPlace < due.from && !listed.has(_id)) return [];
    const { title, status, dueDate } = told as unknown as Due;
    return [{ _id: _id as Due["_id"], title, status, dueDate, projectId: due.projectId as Due["projectId"] }];
  });
  if (joined.length === 0 && range.tasks.every(isIn)) return range;
  return { ...range, tasks: [...range.tasks.filter(isIn), ...joined] };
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
