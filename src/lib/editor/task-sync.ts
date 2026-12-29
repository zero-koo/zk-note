/**
 * Keeping a 노트's checkboxes and their 태스크 in step (issue #9, ADR-0012).
 *
 * The 태스크 is the original. A checkbox with an id is a view of it: it shows
 * the 태스크's current title and done-ness, and editing it edits the 태스크.
 * The 노트 saves only the checkbox's id (ADR-0014), so a checkbox opens
 * unfilled and shows its 태스크 once it is looked up. This module decides
 * what to do when a view and its 태스크 disagree. It only plans — the editor screen carries the plan out — so the
 * rules can be checked without an editor or a backend.
 *
 *   - A checkbox with a title and no 태스크 gets one: no id, or an id that is
 *     not one of the 소유자's 태스크. An empty checkbox is not a 태스크 yet.
 *     One whose 태스크 was deleted for good while the 노트 was open is emptied
 *     by the editor screen instead (ADR-0060).
 *   - Checkboxes with the same id — copies — are views of one 태스크, in one
 *     노트 as across 노트.
 *   - The blocks under a checkbox's line are the 태스크's detail, shown in
 *     every copy like the title. A title is plain text: a line with marks
 *     or 노트 links is rewritten as plain text.
 *   - Each of title, done-ness and detail goes the way it changed: a copy edited here
 *     since the last plan is sent to the 태스크 and shown in every copy; a
 *     태스크 changed elsewhere is shown in every copy. When both changed, the
 *     edit here wins — it is the line being typed in — though the backend keeps
 *     what was saved first: a detail then goes into a 충돌 사본, and a title or
 *     status waits in 「확인할 것」 (ADR-0026).
 *     A copy not filled yet has nothing of its own to send: it shows the 태스크.
 *   - A 태스크 in the 휴지통 (ADR-0017), or whose detail a newer app wrote
 *     with what this one does not know (ADR-0034), always wins and is sent nothing, so
 *     what is typed into its checkbox goes back and never makes a 태스크.
 */

import type { Fragment, Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { Id } from "../../../convex/_generated/dataModel.js";
import { isClosed, type Status } from "../../../convex/taskStatus.ts";
import { type Base, baseAt } from "../drafts/edits.ts";

/** A 태스크 checkbox as the 노트 holds it. */
export interface Checkbox {
  pos: number;
  taskId: string | null;
  /** It shows its 태스크. False for a checkbox just read from storage or pasted. */
  filled: boolean;
  title: string;
  /** The line holds plain text only: no marks, no 노트 links. */
  plain: boolean;
  /** The blocks under the line, as `tasks.detail` stores them. */
  detail: string;
  checked: boolean;
}

/**
 * What the backend says about an id: the 태스크, or null when it is not the
 * 소유자's. `id` is the checked form of the string the 노트 carried.
 */
export type KnownTask = {
  id: Id<"tasks">;
  title: string;
  status: Status;
  /** In the form a checkbox's `detail` takes; null when never set. */
  detail: string | null;
  /** Which save of the detail this is; absent before the first since zk-note#15. */
  detailVersion?: number;
  frozen: FrozenBy | null;
} | null;

/**
 * Why nothing here changes a 태스크 that is still the 소유자's: it is in the
 * 휴지통 (ADR-0017), or a newer app wrote its detail with what this one does
 * not know (ADR-0034).
 */
export type FrozenBy = "deleted" | "unknown";

/** A 태스크's title, done-ness and detail, as one side holds them. */
export interface TaskFace {
  title: string;
  done: boolean;
  detail: string;
}

/**
 * Per 태스크, what this 노트 last saw from the backend and last settled its
 * copies on. A side that differs from its entry has changed since.
 */
export interface Agreed {
  server: TaskFace;
  doc: TaskFace;
  /** What `doc.done` stands for: the status an edit of it is made over. */
  status: Status;
}

export type TaskSyncStep =
  /** One 태스크 for every checkbox at `positions`: a checkbox and its copies. */
  | { kind: "create"; positions: number[]; title: string; done: boolean; detail: string }
  /** `from` is what the 노트 showed before the edit, here and in `setStatus`. */
  | { kind: "rename"; taskId: Id<"tasks">; from: string; title: string }
  | { kind: "setDetail"; taskId: Id<"tasks">; detail: string }
  /** The checkbox was toggled: carry it to the 태스크. */
  | { kind: "setStatus"; taskId: Id<"tasks">; from: Status; to: Status }
  /** Show the 태스크's done-ness in the checkbox. */
  | { kind: "check"; pos: number; checked: boolean }
  /** Show the 태스크's title as the checkbox's text, replacing what is there. */
  | { kind: "retitle"; pos: number; title: string }
  /** Show the 태스크's detail under the checkbox, replacing what is there. */
  | { kind: "redetail"; pos: number; detail: string }
  /** The checkbox now shows its 태스크, or that it has none. */
  | { kind: "fill"; pos: number };

/**
 * A checkbox inside the detail of its own 태스크 is left out: showing it
 * would show that detail again inside itself, without end.
 *
 * @param writeDetail  The blocks under a line as stored (`detailCodec`).
 */
export function checkboxes(doc: ProseMirrorNode, writeDetail: (blocks: Fragment) => string): Checkbox[] {
  const found: Checkbox[] = [];
  const visit = (parent: ProseMirrorNode, start: number, open: ReadonlySet<string>) => {
    parent.forEach((node, offset) => {
      const pos = start + offset;
      if (node.type.name !== "taskItem") {
        visit(node, pos + 1, open);
        return;
      }
      const taskId: string | null = node.attrs.taskId ?? null;
      if (taskId !== null && open.has(taskId)) {
        return;
      }
      const line = node.firstChild;
      found.push({
        pos,
        taskId,
        filled: node.attrs.filled === true,
        title: line ? titleOf(line) : "",
        plain: line ? isPlain(line) : true,
        detail: writeDetail(node.content.cut(line?.nodeSize ?? 0)),
        checked: node.attrs.checked === true,
      });
      visit(node, pos + 1, taskId === null ? open : new Set(open).add(taskId));
    });
  };
  visit(doc, 0, new Set());
  return found;
}

function isPlain(line: ProseMirrorNode): boolean {
  let plain = true;
  for (const child of line.children) {
    if (!child.isText || child.marks.length > 0) {
      plain = false;
    }
  }
  return plain;
}

/**
 * The line's text as a 태스크 title: plain text, marks dropped. A 노트 link
 * counts as its `[[name]]`, so a title that mentions one still says so.
 */
function titleOf(line: ProseMirrorNode): string {
  return line
    .textBetween(0, line.content.size, "", (leaf) => (leaf.type.name === "wikiLink" ? `[[${leaf.attrs.target}]]` : ""))
    .trim();
}

/**
 * @param known   Answers for the ids looked up so far; an absent id has not
 *                been answered yet and is left alone.
 * @param agreed  Per 태스크, what this 노트 last settled on.
 * @param restored  By a checkbox's `pos`, the status an undo or redo toggled
 *                it back to. A toggle by hand makes it 완료 or 할 일.
 * @returns the steps, and `agreed` as it stands once they are carried out.
 */
export function planTaskSync(
  items: readonly Checkbox[],
  known: ReadonlyMap<string, KnownTask>,
  agreed: ReadonlyMap<string, Agreed>,
  restored: ReadonlyMap<number, Status> = new Map(),
): { steps: TaskSyncStep[]; agreed: Map<string, Agreed> } {
  const steps: TaskSyncStep[] = [];
  const nextAgreed = new Map(agreed);
  const copies = new Map<string, Checkbox[]>();

  for (const item of items) {
    if (item.taskId === null) {
      if (item.title !== "") {
        steps.push({
          kind: "create",
          positions: [item.pos],
          title: item.title,
          done: item.checked,
          detail: item.detail,
        });
      }
      continue;
    }
    copies.set(item.taskId, [...(copies.get(item.taskId) ?? []), item]);
  }

  for (const [id, group] of copies) {
    const task = known.get(id);
    if (task === undefined) {
      continue;
    }
    const [first] = group;

    if (task === null) {
      const titled = group.find((c) => c.title !== "");
      if (titled) {
        steps.push({
          kind: "create",
          positions: group.map((c) => c.pos),
          title: titled.title,
          done: first.checked,
          detail: first.detail,
        });
      }
      for (const c of group) {
        if (!c.filled) {
          steps.push({ kind: "fill", pos: c.pos });
        }
      }
      continue;
    }

    // A frozen 태스크 is always seen as for the first time, so the first
    // plan after it is restored has no edit from before to send. What was
    // written before a newer app's detail came is sent once more: the
    // backend keeps it as a 충돌 사본.
    const last = task.frozen === "deleted" ? undefined : agreed.get(task.id);
    const server: TaskFace = {
      title: task.title,
      done: isClosed(task.status),
      detail: task.detail ?? last?.doc.detail ?? "",
    };
    const shown: TaskFace = { ...server };
    let { status } = task;
    if (last === undefined) {
      // A 태스크 whose detail was never set takes the 노트's: what is under
      // the line was written before details were the 태스크's, and is kept.
      if (task.detail === null) {
        shown.detail = first.detail;
        if (first.detail !== "" && !task.frozen) {
          steps.push({ kind: "setDetail", taskId: task.id, detail: first.detail });
        }
      }
    } else {
      const edited = group.filter((c) => c.filled);
      const title = settle(
        edited.find((c) => c.title !== "" && c.title !== last.doc.title)?.title,
        server.title,
        side(last, "title"),
      );
      shown.title = title.shown;
      if (title.send) {
        steps.push({ kind: "rename", taskId: task.id, from: last.doc.title, title: title.shown });
      }

      const toggled = edited.find((c) => c.checked !== last.doc.done);
      const done = settle(toggled?.checked, server.done, side(last, "done"));
      shown.done = done.shown;
      if (done.shown !== server.done) {
        ({ status } = last);
      }
      if (toggled && done.send) {
        status = restored.get(toggled.pos) ?? (done.shown ? "done" : "todo");
        steps.push({ kind: "setStatus", taskId: task.id, from: last.status, to: status });
      }

      const detail = settle(edited.find((c) => c.detail !== last.doc.detail)?.detail, server.detail, side(last, "detail"));
      shown.detail = detail.shown;
      if (detail.send) {
        steps.push({ kind: "setDetail", taskId: task.id, detail: detail.shown });
      }
    }

    for (const c of group) {
      if (c.checked !== shown.done) {
        steps.push({ kind: "check", pos: c.pos, checked: shown.done });
      }
      // An emptied line is being retyped; filling it back in would fight the
      // 사용자. It shows the title again the next time the 노트 opens.
      const emptied = c.title === "" && c.filled && last !== undefined;
      if ((c.title !== shown.title || !c.plain) && !emptied) {
        steps.push({ kind: "retitle", pos: c.pos, title: shown.title });
      }
      if (c.detail !== shown.detail) {
        steps.push({ kind: "redetail", pos: c.pos, detail: shown.detail });
      }
      if (!c.filled) {
        steps.push({ kind: "fill", pos: c.pos });
      }
    }
    if (task.frozen) {
      nextAgreed.delete(task.id);
    } else {
      nextAgreed.set(task.id, { server, doc: shown, status });
    }
  }
  return { steps, agreed: nextAgreed };
}

/** Whether every checkbox of the 태스크 `id` shows what this 노트 last settled it on: nothing was written on one since. */
export function isAsSettled(items: readonly Checkbox[], id: string, last: Agreed | undefined): boolean {
  return (
    last !== undefined && items.every((c) => c.taskId !== id || (c.title === last.doc.title && c.detail === last.doc.detail))
  );
}

/** Whether a checkbox has something written or ticked on it that its 태스크, if any, was not sent yet. `last` is that 태스크's. */
export function hasUnsent(c: Checkbox, last: Agreed | undefined): boolean {
  if (c.taskId === null) {
    return c.title !== "" || c.detail !== "";
  }
  const isEdited = last && (c.title !== last.doc.title || c.detail !== last.doc.detail || c.checked !== last.doc.done);
  return c.filled && isEdited === true;
}

export function side<K extends keyof TaskFace>(agreed: Agreed, key: K): Side<TaskFace[K]> {
  return { server: agreed.server[key], doc: agreed.doc[key] };
}

/** One value of a 태스크 as a view and the backend last agreed on it. */
export interface Side<T> {
  server: T;
  doc: T;
}

/**
 * Settle one value between a view and its 태스크. `edit` is the value
 * edited in this view since `last`, if any: it wins and is sent unless the
 * backend has moved to it. An edit back to what the backend had is sent too,
 * after the one still on its way. Otherwise the view shows a value changed on
 * the backend, or keeps what it showed while the backend has not moved — a
 * sent value that has not arrived yet is not undone.
 */
export function settle<T>(edit: T | undefined, server: T, last: Side<T>): { shown: T; send: boolean } {
  if (edit !== undefined) {
    return { shown: edit, send: edit !== server || server === last.server };
  }
  return { shown: server === last.server ? last.doc : server, send: false };
}

/**
 * The run the next edit of a detail belongs to. It is `held`, that of the
 * detail the 태스크 holds now, when the view shows that detail or edited the
 * same text. Otherwise the edit is late and stays in the run of what it was
 * made on, so that the backend sees it is. `held` being that very run means
 * another view on this device carried it on: the edit then goes on its own.
 */
export function nextRun(last: (Side<string> & { run: Base }) | null, server: string, shown: string, held: Base): Base {
  if (!last || shown === server || server === last.server) {
    return { version: held.version, saveKey: held.saveKey };
  }
  return held.saveKey === last.run.saveKey ? baseAt(last.run.version) : last.run;
}

/** The ids the 노트's checkboxes carry, without repeats, in document order. */
export function taskIds(doc: ProseMirrorNode): string[] {
  const ids = new Set<string>();
  doc.descendants((node) => {
    if (node.type.name === "taskItem" && node.attrs.taskId) {
      ids.add(node.attrs.taskId);
    }
  });
  return [...ids];
}
