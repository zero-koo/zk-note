/**
 * Carries out `planTaskSync` for the open 노트: looks its checkboxes' 태스크
 * up, and turns each planned step into a mutation or an editor change.
 *
 * Plans run when the 태스크 answer changes (a toggle from the 태스크 list
 * shows up at once), after the 사용자 pauses typing (a title is sent once it
 * is written, not letter by letter), and when the 노트 closes (a toggle made
 * just before leaving still reaches its 태스크). Editor changes made here are
 * not undoable: the 사용자 did not make them. Filling a checkbox in does not
 * change the 노트 as stored, which holds only the 태스크's id (ADR-0014).
 *
 * A change goes to the outbox, which lays it over the answers until the
 * server has it, so an edit made offline is one like any other (ADR-0026).
 * Offline the answers are what this device kept. A locked editor shows those
 * too, but sends nothing and settles on nothing, so once unlocked the 태스크
 * are seen as for the first time.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import type { Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { api } from "../../../convex/_generated/api";
import { detailCodec, unsentOver, type DetailCodec } from "~/lib/editor/task-detail";
import { useConnection } from "~/lib/connection";
import { useUnsentDetails } from "../drafts/DraftsProvider";
import { useTaskEdits, type ShownTask } from "../drafts/use-task-edits";
import { baseAt, type Base } from "~/lib/drafts/outbox";
import { showFolded } from "~/lib/editor/task-fold";
import { lockUnfilled, showTaskStates } from "~/lib/editor/task-status";
import type { Id } from "../../../convex/_generated/dataModel";
import { newestById, useKeptResults, useQueryResult } from "~/lib/query-cache";
import {
  checkboxes,
  nextRun,
  planTaskSync,
  settle as settleValue,
  side,
  taskIds,
  type Agreed,
  type FrozenBy,
  type Side,
  type KnownTask,
  type TaskSyncStep,
} from "~/lib/editor/task-sync";
import type { Status } from "../../../convex/taskStatus";

/** How long typing must pause before a checkbox's text is sent as its title. */
export const TASK_SYNC_DELAY_MS = 500;

/** The steps that change what the editor shows and not a 태스크. */
const SHOWS_ONLY: ReadonlySet<TaskSyncStep["kind"]> = new Set(["check", "retitle", "redetail", "fill"]);

/** Marks the editor changes this hook makes, so they do not schedule another plan. */
const OWN_CHANGE = "taskSync";

/**
 * @param noteId  The 노트 a new 태스크 is made from, if the editor shows one.
 * @param isLocked  Whether the editor takes no edit yet.
 * @param canCreate  Whether a new checkbox may be made a 태스크 yet.
 * @returns `isAllLive` tells whether the server has said what each 태스크 in the editor is now, and `isAllShown` whether
 *   it or this device has.
 */
export function useTaskSync(
  editor: Editor | null,
  noteId: Id<"notes"> | undefined,
  { isLocked, canCreate }: { isLocked: boolean; canCreate: boolean },
): { isAllLive: () => boolean; isAllShown: () => boolean } {
  const create = useMutation(api.tasks.create);
  const updateTask = useMutation(api.tasks.update);
  const taskEdits = useTaskEdits();
  const [unsentDetails, unsentDetail] = useUnsentDetails();
  const { isConfirmed, isOffline } = useConnection();
  const remove = useMutation(api.tasks.remove);

  // Serialized so an edit that keeps the same ids does not restart the query.
  const [idKey, setIdKey] = useState("[]");
  const ids = useMemo(() => JSON.parse(idKey) as string[], [idKey]);
  const found = useQueryResult(api.tasks.lookup, ids.length > 0 ? { taskIds: ids } : "skip");
  const isLive = found.value !== undefined && !found.isFromDevice;
  // With the server's on its way, an old answer would look like a change made
  // elsewhere, and undo one made here.
  const whole = isLive || isLocked ? found.value : undefined;
  // An edit made offline can leave a set of 태스크 this device never looked up as one.
  const kept = useKeptResults(api.tasks.lookup, (isLocked || isOffline) && whole === undefined && ids.length > 0);
  const answer = useMemo(() => whole ?? (kept.length > 0 ? pickKept(ids, kept) : undefined), [whole, kept, ids]);
  const codec = useMemo(() => (editor ? detailCodec(editor) : null), [editor]);
  const known = useMemo(
    () =>
      new Map<string, KnownTask>(
        (answer ?? []).map(({ taskId, task }) => [
          taskId,
          task && {
            id: task._id,
            title: task.title,
            status: task.status,
            // Read and written back, so it compares with what a 노트 holds.
            detail: task.detail === undefined || !codec ? null : codec.write(codec.read(task.detail)),
            detailVersion: task.detailVersion,
            frozen: codec && frozenBy(codec, task),
          },
        ]),
      ),
    [answer, codec],
  );

  const agreed = useRef(new Map<string, Agreed>());
  // The 태스크 whose text is in the editor only because this device kept it,
  // until the server says it has them.
  const lent = useRef(new Set<string>());
  // Per 태스크, the run the next edit of its detail here belongs to.
  const runs = useRef(new Map<string, Base>());
  // Set when the 노트 closes. TipTap destroys the editor a moment later, so
  // `isDestroyed` alone would let a late answer edit a 노트 that is no longer
  // being saved.
  const closed = useRef(false);
  // `closing`: the 노트 is closing, so a new 태스크's id could not be put
  // on its checkbox any more. Those wait for the next open.
  const sync = useRef((_editor: Editor, _closing = false) => {});
  sync.current = (editor, closing) => {
    const codec = detailCodec(editor);
    // A detail not sent yet, from this view or another, stands for the
    // 태스크's, which is still the old one.
    const current = new Map(known);
    for (const [id, task] of known) {
      const unsent = task && unsentDetail(task.id);
      if (unsent) {
        const detail = codec.write(codec.read(unsentOver(unsent.doc, task.detail ?? "")));
        current.set(id, { ...task, detail, frozen: task.frozen ?? frozenBy(codec, { detail: unsent.doc }) });
      }
      if (task && isLive) lent.current.delete(id);
    }
    // A new 태스크 asks anew for all of them. No later plan will have that
    // answer, so each goes by what this 노트 last saw of it.
    if (closing) {
      for (const [id, { server, status }] of agreed.current) {
        if (!known.has(id)) current.set(id, { id: id as Id<"tasks">, ...server, status, frozen: null });
      }
    }
    const plan = planTaskSync(checkboxes(editor.state.doc, codec.write), current, agreed.current);
    if (isLocked) plan.agreed.clear();
    for (const [id, { server, doc }] of plan.agreed) {
      // Unanswered, its detail is still from the run it was.
      if (!known.has(id)) continue;
      const last = agreed.current.get(id);
      const run = runs.current.get(id);
      const held = unsentDetail(id)?.base ?? baseAt(known.get(id)?.detailVersion ?? 0);
      runs.current.set(id, nextRun(last && run ? { ...side(last, "detail"), run } : null, server.detail, doc.detail, held));
    }
    agreed.current = plan.agreed;

    const shownTask = (taskId: Id<"tasks">, before: Partial<ShownTask> = {}): ShownTask => {
      const { title, status } = current.get(taskId)!;
      return { _id: taskId, title, status, ...before };
    };

    const { tr } = editor.state;
    // Positions come from the document as planned; earlier retitles shift them.
    // A checkbox inside detail an earlier step replaced is gone; the next
    // plan sees the one that took its place.
    const item = (pos: number) => {
      const mapped = tr.mapping.mapResult(pos);
      const node = mapped.deleted ? null : tr.doc.nodeAt(mapped.pos);
      return node?.type.name === "taskItem" ? { pos: mapped.pos, node } : null;
    };
    for (const step of plan.steps) {
      if (step.kind === "create") {
        if (closing) continue;
        // The server has no such 태스크 any more. Left in, what the device
        // knew of it would be made into a new one.
        const isLent = (pos: number) => lent.current.has(item(pos)?.node.attrs.taskId);
        if (step.positions.some(isLent)) {
          for (const pos of step.positions) {
            const it = item(pos);
            if (!it) continue;
            tr.replaceWith(it.pos + 1, it.pos + it.node.nodeSize - 1, editor.schema.nodes.paragraph.create());
          }
          continue;
        }
        if (!canCreate) continue;
      }
      if (isLocked && !SHOWS_ONLY.has(step.kind)) continue;
      switch (step.kind) {
        case "check": {
          const it = item(step.pos);
          if (it) tr.setNodeMarkup(it.pos, undefined, { ...it.node.attrs, checked: step.checked });
          break;
        }
        case "retitle": {
          const it = item(step.pos);
          if (!it) break;
          if (!isLive && it.node.firstChild!.content.size === 0) lent.current.add(it.node.attrs.taskId);
          // The line is the item's first child; its content starts two past the item.
          const from = it.pos + 2;
          const text = step.title === "" ? [] : editor.schema.text(step.title);
          tr.replaceWith(from, from + it.node.firstChild!.content.size, text);
          break;
        }
        case "redetail": {
          const it = item(step.pos);
          if (!it) break;
          const from = it.pos + 1 + it.node.firstChild!.nodeSize;
          tr.replaceWith(from, it.pos + it.node.nodeSize - 1, codec.read(step.detail));
          break;
        }
        case "fill": {
          const it = item(step.pos);
          if (it) tr.setNodeMarkup(it.pos, undefined, { ...it.node.attrs, filled: true });
          break;
        }
        case "setDetail": {
          // What is sent counts as seen: refused, it gives way to what the 태스크 holds.
          const settled = agreed.current.get(step.taskId);
          if (settled) settled.server = { ...settled.server, detail: step.detail };
          taskEdits.saveDetail(shownTask(step.taskId), step.detail, runs.current.get(step.taskId)!);
          break;
        }
        case "create": {
          const key = crypto.randomUUID();
          for (const pos of step.positions) {
            const it = item(pos);
            if (it) tr.setNodeMarkup(it.pos, undefined, { ...it.node.attrs, pendingKey: key });
          }
          create({
            title: step.title,
            status: step.done ? "done" : "todo",
            detail: step.detail,
            linkedNoteId: noteId,
          }).then(
            (taskId) => {
              const face = { title: step.title, done: step.done, detail: step.detail };
              agreed.current.set(taskId, { server: face, doc: face, status: step.done ? "done" : "todo" });
              runs.current.set(taskId, baseAt(0));
              // The 노트 closed before the id could be put on its checkbox,
              // so the saved body has none and the next open makes the
              // 태스크 again. Keep only that one.
              if (closed.current || !settle(editor, key, taskId)) void remove({ taskId });
            },
            () => settle(editor, key, null),
          );
          break;
        }
        case "rename":
          taskEdits.rename(shownTask(step.taskId, { title: step.from }), step.title);
          break;
        case "setDone":
          taskEdits.setStatus(shownTask(step.taskId, { status: step.from }), step.done ? "done" : "todo");
          break;
      }
    }
    if (!tr.docChanged || editor.isDestroyed) return;
    dispatchOwn(editor, tr);
    // A detail shown here brings checkboxes of its own, unfilled. When their
    // 태스크 are known already, no new answer will come to fill them.
    const unfilled = checkboxes(editor.state.doc, codec.write).some(
      (c) => !c.filled && !c.pending && c.taskId !== null && known.has(c.taskId),
    );
    if (unfilled && !closing) sync.current(editor);
  };

  useEffect(() => {
    if (!editor) return;
    const trackIds = () => setIdKey(JSON.stringify(taskIds(editor.state.doc)));
    // Opening plans once, from the effect below.
    trackIds();
    const stop = whenTypingPauses(editor, OWN_CHANGE, () => sync.current(editor), trackIds);
    return () => {
      stop();
      sync.current(editor, true);
      closed.current = true;
    };
  }, [editor]);

  useEffect(() => {
    if (editor && !editor.view.composing) sync.current(editor);
  }, [editor, known, unsentDetails, isLocked, canCreate]);

  // While the server's answer is on its way, a checkbox is filled in before anyone could write in it.
  useEffect(() => {
    if (editor) lockUnfilled(editor, !isLocked && isOffline);
  }, [editor, isLocked, isOffline]);

  useEffect(() => {
    // A new 태스크 asks anew for all of them. What the last answer showed stays
    // meanwhile: a detail unfolding above the caret breaks Hangul on Android.
    if (!editor || !answer) return;
    const codec = detailCodec(editor);
    showTaskStates(editor, {
      statuses: answer.flatMap(({ taskId, task }) => (task ? [[taskId, task.status] as [string, Status]] : [])),
      frozen: answer.flatMap(({ taskId, task }) => {
        const by = task && (frozenBy(codec, task) ?? frozenBy(codec, { detail: unsentDetails.get(taskId)?.doc }));
        return by ? [[taskId, by] as [string, FrozenBy]] : [];
      }),
    });
  }, [editor, answer, unsentDetails]);

  // Folding is the 태스크's too (ADR-0013), settled like its other values:
  // a fold made here is not undone by an answer that predates it.
  const folds = useRef(new Map<string, Side<boolean>>());
  const showFolds = useRef(() => {});
  showFolds.current = () => {
    // Stays as it is until the answer comes, as the statuses do.
    if (!editor || !answer) return;
    const ids: string[] = [];
    for (const { taskId, task } of answer) {
      if (!task) continue;
      const last = folds.current.get(taskId);
      const shown = last ? settleValue(undefined, task.detailFolded, last).shown : task.detailFolded;
      folds.current.set(taskId, { server: task.detailFolded, doc: shown });
      if (shown) ids.push(taskId);
    }
    showFolded(editor, ids);
  };
  useEffect(() => {
    if (!editor) return;
    editor.storage.taskFold.onFold = (taskId, folded) => {
      const task = known.get(taskId);
      // A frozen 태스크 is sent nothing (ADR-0017); the fold stays on this screen.
      // So does one made before the server accepted the session: a fold is not worth an edit kept for it.
      if (!task || task.frozen || isLocked || !isConfirmed) return;
      const server = folds.current.get(taskId)?.server ?? !folded;
      folds.current.set(taskId, { server, doc: folded });
      updateTask({ taskId: task.id, detailFolded: folded }).catch(() => {
        folds.current.delete(taskId);
        showFolds.current();
      });
    };
    showFolds.current();
  }, [editor, answer, known, updateTask, isLocked, isConfirmed]);

  // The editor is asked, since it may show other 태스크 than when this rendered.
  const knowsAll = (hasAnswer: boolean) =>
    editor !== null && JSON.stringify(taskIds(editor.state.doc)) === idKey && (ids.length === 0 || hasAnswer);
  return { isAllLive: () => knowsAll(isLive), isAllShown: () => knowsAll(ids.every((id) => known.has(id))) };
}

type Lookup = FunctionReturnType<typeof api.tasks.lookup>;

/** What was last kept of each of `ids`, leaving out those never seen. */
function pickKept(ids: string[], kept: Lookup[]): Lookup {
  const last = newestById(kept, ({ taskId }) => taskId);
  return ids.flatMap((id) => last.get(id) ?? []);
}

/**
 * Run `sync` once typing pauses, waiting out IME composition: changing the
 * document mid-composition breaks the IME's input. Changes tagged `ownChange`
 * were made by a sync and do not schedule one. Returns a function that stops
 * listening.
 */
export function whenTypingPauses(
  editor: Editor,
  ownChange: string,
  sync: () => void,
  onEveryUpdate: () => void = () => {},
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (editor.view.composing) schedule();
      else sync();
    }, TASK_SYNC_DELAY_MS);
  };
  const onUpdate = ({ transaction }: { transaction: Transaction }) => {
    onEveryUpdate();
    if (!transaction.getMeta(ownChange)) schedule();
  };
  editor.on("update", onUpdate);
  return () => {
    clearTimeout(timer);
    editor.off("update", onUpdate);
  };
}

function dispatchOwn(editor: Editor, tr: Transaction): void {
  editor.view.dispatch(tr.setMeta("addToHistory", false).setMeta(OWN_CHANGE, true));
}

/** Why a 태스크, or one with this unsent detail, takes no change here. */
function frozenBy(codec: DetailCodec, { deleted, detail }: { deleted?: boolean; detail?: string }): FrozenBy | null {
  if (deleted) return "deleted";
  return detail !== undefined && !codec.knows(detail) ? "unknown" : null;
}

/**
 * Put the new 태스크's id on the checkboxes that asked for it, wherever they
 * have moved since. When creating failed, clear the mark instead: the
 * next edit tries again. Returns false when the editor is gone and nothing
 * could be put anywhere. A checkbox deleted in the meantime leaves the
 * 태스크 behind, as a deleted checkbox always does (ADR-0012).
 */
function settle(editor: Editor, key: string, taskId: string | null): boolean {
  if (editor.isDestroyed) return false;
  const { tr } = editor.state;
  tr.doc.descendants((node, pos) => {
    if (node.type.name === "taskItem" && node.attrs.pendingKey === key) {
      tr.setNodeMarkup(pos, undefined, {
        ...node.attrs,
        pendingKey: null,
        taskId: taskId ?? node.attrs.taskId,
        filled: taskId !== null || node.attrs.filled,
      });
    }
  });
  if (tr.docChanged) dispatchOwn(editor, tr);
  return true;
}
