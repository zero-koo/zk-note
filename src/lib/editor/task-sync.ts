/**
 * Keeping a 노트's checkboxes and their 태스크 in step (issue #9, ADR-0012).
 *
 * A 태스크 lives in the database; a checkbox is how a 노트 shows it, tied to
 * it by the id comment (ADR-0003). This module decides what to do when the
 * two disagree. It only plans — the editor screen carries the plan out — so
 * the rules can be checked without an editor or a backend.
 *
 *   - A checkbox with a title and no 태스크 gets one: no id, or an id that is
 *     not one of the 소유자's 태스크. An empty checkbox is not a 태스크 yet.
 *   - Checkboxes with the same id — copies — show the same 태스크, in one
 *     노트 as across 노트. Ticking one ticks them all.
 *   - The 태스크's title follows the text of the first copy in the 노트,
 *     when that text changes. Other copies' text is theirs to keep.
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

/** Per 태스크, what this 노트 last settled on: done-ness, and its first copy's text. */
export interface Agreed {
  done: boolean;
  text: string;
}

export type TaskSyncStep =
  /** One 태스크 for every checkbox at `positions`: a checkbox and its copies. */
  | { kind: "create"; positions: number[]; title: string; done: boolean }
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
 * @param agreed  Per 태스크, what this 노트 last settled on.
 * @returns the steps, and `agreed` as it stands once they are carried out.
 */
export function planTaskSync(
  items: readonly Checkbox[],
  known: ReadonlyMap<string, KnownTask>,
  agreed: ReadonlyMap<string, Agreed>,
): { steps: TaskSyncStep[]; agreed: Map<string, Agreed> } {
  const steps: TaskSyncStep[] = [];
  const nextAgreed = new Map(agreed);
  const copies = new Map<string, Checkbox[]>();

  for (const item of items) {
    if (item.pending) continue;
    if (item.taskId === null) {
      if (item.title !== "") {
        steps.push({ kind: "create", positions: [item.pos], title: item.title, done: item.checked });
      }
      continue;
    }
    copies.set(item.taskId, [...(copies.get(item.taskId) ?? []), item]);
  }

  for (const [id, group] of copies) {
    const task = known.get(id);
    if (task === undefined) continue;
    const first = group[0];

    if (task === null) {
      const titled = group.find((c) => c.title !== "");
      if (titled) {
        steps.push({
          kind: "create",
          positions: group.map((c) => c.pos),
          title: titled.title,
          done: first.checked,
        });
      }
      continue;
    }

    const last = agreed.get(task.id);
    // Only an edit is sent: two 노트 open at once with different text would
    // otherwise rename the 태스크 back and forth.
    const edited = first.title !== (last?.text ?? task.title);
    if (first.title !== "" && edited && first.title !== task.title) {
      steps.push({ kind: "rename", taskId: task.id, title: first.title });
    }

    let done = task.done;
    if (last !== undefined && task.done === last.done) {
      const toggled = group.find((c) => c.checked !== last.done);
      if (toggled) {
        done = toggled.checked;
        steps.push({ kind: "setDone", taskId: task.id, done });
      }
    }
    for (const c of group) {
      if (c.checked !== done) steps.push({ kind: "check", pos: c.pos, checked: done });
    }
    nextAgreed.set(task.id, { done, text: first.title });
  }
  return { steps, agreed: nextAgreed };
}

/** The ids the 노트's checkboxes carry, without repeats, in document order. */
export function taskIds(items: readonly Checkbox[]): string[] {
  return [...new Set(items.flatMap((i) => (i.taskId ? [i.taskId] : [])))];
}
