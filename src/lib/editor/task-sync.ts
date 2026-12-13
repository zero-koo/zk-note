/**
 * Keeping a 노트's checkboxes and their 태스크 in step (issue #9, ADR-0012).
 *
 * A 태스크 lives in the database; a checkbox is how a 노트 shows it, tied to
 * it by the id comment (ADR-0003). This module decides what to do when the
 * two disagree. It only plans — the editor screen carries the plan out — so
 * the rules can be checked without an editor or a backend.
 *
 *   - A checkbox with a title and no 태스크 gets one: no id, an id that is not
 *     one of the 소유자's 태스크, or an id an earlier checkbox in the same 노트
 *     already holds (a copy). An empty checkbox is not a 태스크 yet.
 *   - The 태스크's title follows the checkbox's text.
 *   - Done-ness goes whichever way changed since the two last agreed. On first
 *     sight the 태스크 wins: it is the source of truth for status, the
 *     checkbox a copy.
 */

import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { Id } from "../../../convex/_generated/dataModel";

/** A 태스크 checkbox as the 노트 holds it. */
export interface Checkbox {
  pos: number;
  taskId: string | null;
  /** Its 태스크 is being created. */
  pending: boolean;
  title: string;
  checked: boolean;
}

/**
 * What the backend says about an id: the 태스크, or null when it is not the
 * 소유자's. `id` is the checked form of the string the markdown carried.
 */
export type KnownTask = { id: Id<"tasks">; title: string; done: boolean } | null;

export type TaskSyncStep =
  | { kind: "create"; pos: number; title: string; done: boolean }
  | { kind: "rename"; taskId: Id<"tasks">; title: string }
  /** The checkbox was toggled: carry it to the 태스크. */
  | { kind: "setDone"; taskId: Id<"tasks">; done: boolean }
  /** The 태스크 was toggled elsewhere: carry it to the checkbox. */
  | { kind: "check"; pos: number; checked: boolean };

export function checkboxes(doc: ProseMirrorNode): Checkbox[] {
  const found: Checkbox[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "taskItem") return;
    found.push({
      pos,
      taskId: node.attrs.taskId ?? null,
      pending: node.attrs.pendingKey != null,
      title: node.firstChild?.textContent.trim() ?? "",
      checked: node.attrs.checked === true,
    });
  });
  return found;
}

/**
 * @param known   Answers for the ids looked up so far; an absent id has not
 *                been answered yet and is left alone.
 * @param agreed  Per 태스크, the done-ness checkbox and 태스크 last agreed on.
 * @returns the steps, and `agreed` as it stands once they are carried out.
 */
export function planTaskSync(
  items: readonly Checkbox[],
  known: ReadonlyMap<string, KnownTask>,
  agreed: ReadonlyMap<string, boolean>,
): { steps: TaskSyncStep[]; agreed: Map<string, boolean> } {
  const steps: TaskSyncStep[] = [];
  const nextAgreed = new Map(agreed);
  const seen = new Set<string>();

  for (const item of items) {
    if (item.pending) continue;
    const ownId = item.taskId !== null && !seen.has(item.taskId) ? item.taskId : null;
    const task = ownId === null ? null : known.get(ownId);
    if (task === undefined) continue;

    if (task === null) {
      if (item.title !== "") {
        steps.push({ kind: "create", pos: item.pos, title: item.title, done: item.checked });
      }
      continue;
    }

    seen.add(task.id);
    if (item.title !== "" && item.title !== task.title) {
      steps.push({ kind: "rename", taskId: task.id, title: item.title });
    }

    const last = agreed.get(task.id);
    if (last === undefined || task.done !== last) {
      if (item.checked !== task.done) {
        steps.push({ kind: "check", pos: item.pos, checked: task.done });
      }
      nextAgreed.set(task.id, task.done);
    } else if (item.checked !== last) {
      steps.push({ kind: "setDone", taskId: task.id, done: item.checked });
      nextAgreed.set(task.id, item.checked);
    }
  }
  return { steps, agreed: nextAgreed };
}

/** The ids the 노트's checkboxes carry, without repeats, in document order. */
export function taskIds(items: readonly Checkbox[]): string[] {
  return [...new Set(items.flatMap((i) => (i.taskId ? [i.taskId] : [])))];
}
