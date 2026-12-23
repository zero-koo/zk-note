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
 * A change sent to a 태스크 is kept as a draft until it lands (ADR-0015).
 */

import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useMutation } from "convex/react";
import type { Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { api } from "../../../convex/_generated/api";
import { detailCodec } from "~/lib/editor/task-detail";
import { useDrafts, useSendTask } from "../drafts/DraftsProvider";
import { newRun, type DetailRun } from "~/lib/drafts/book";
import { showFolded } from "~/lib/editor/task-fold";
import { showTaskStates } from "~/lib/editor/task-status";
import type { Id } from "../../../convex/_generated/dataModel";
import { useQuery } from "~/lib/query-cache";
import {
  checkboxes,
  planTaskSync,
  settle as settleValue,
  taskIds,
  type Agreed,
  type Side,
  type KnownTask,
} from "~/lib/editor/task-sync";
import { isClosed, type Status } from "../../../convex/taskStatus";

/** How long typing must pause before a checkbox's text is sent as its title. */
export const TASK_SYNC_DELAY_MS = 500;

/** Marks the editor changes this hook makes, so they do not schedule another plan. */
const OWN_CHANGE = "taskSync";

/**
 * @param noteId  The 노트 a new 태스크 is made from, if the editor shows one.
 */
export function useTaskSync(editor: Editor | null, noteId: Id<"notes"> | undefined): void {
  const create = useMutation(api.tasks.create);
  const updateTask = useMutation(api.tasks.update);
  const drafts = useDrafts();
  const sendTask = useSendTask();
  const remove = useMutation(api.tasks.remove);

  // Serialized so an edit that keeps the same ids does not restart the query.
  const [idKey, setIdKey] = useState("[]");
  const ids = useMemo(() => JSON.parse(idKey) as string[], [idKey]);
  const answer = useQuery(api.tasks.lookup, ids.length > 0 ? { taskIds: ids } : "skip");
  const codec = useMemo(() => (editor ? detailCodec(editor) : null), [editor]);
  const known = useMemo(
    () =>
      new Map<string, KnownTask>(
        (answer ?? []).map(({ taskId, task }) => [
          taskId,
          task && {
            id: task._id,
            title: task.title,
            done: isClosed(task.status),
            // Read and written back, so it compares with what a 노트 holds.
            detail: task.detail === undefined || !codec ? null : codec.write(codec.read(task.detail)),
            detailVersion: task.detailVersion,
            deleted: task.deleted,
          },
        ]),
      ),
    [answer, codec],
  );

  const agreed = useRef(new Map<string, Agreed>());
  // Per 태스크, the run of edits made to its detail here belongs to. A new one
  // starts whenever this 노트 and the 태스크 agree on the detail.
  const runs = useRef(new Map<string, DetailRun>());
  // Counts the details whose send is over. The next plan then sees the 태스크 as it is without them.
  const [sendsOver, countSend] = useReducer((n: number) => n + 1, 0);
  // Set when the 노트 closes. TipTap destroys the editor a moment later, so
  // `isDestroyed` alone would let a late answer edit a 노트 that is no longer
  // being saved.
  const closed = useRef(false);
  // `closing`: the 노트 is closing, so a new 태스크's id could not be put
  // on its checkbox any more. Those wait for the next open.
  const sync = useRef((_editor: Editor, _closing = false) => {});
  sync.current = (editor, closing) => {
    const codec = detailCodec(editor);
    // A detail not sent yet stands for the 태스크's, which is still the old
    // one: an edit made on that would come from a stale base.
    const current = new Map(known);
    for (const [id, task] of known) {
      const unsent = task && drafts.unsentDetail(task.id);
      if (unsent) current.set(id, { ...task, detail: codec.write(codec.read(unsent.detail)) });
    }
    const plan = planTaskSync(checkboxes(editor.state.doc, codec.write), current, agreed.current);
    agreed.current = plan.agreed;
    for (const [id, { server, doc }] of plan.agreed) {
      if (server.detail !== doc.detail && runs.current.has(id)) continue;
      runs.current.set(id, drafts.unsentDetail(id) ?? newRun(known.get(id)?.detailVersion));
    }

    // A sent change that fails leaves the 태스크 as it was. Forgetting what
    // this 노트 settled on makes the next plan show the 태스크 again.
    const forget = (taskId: string) => () => {
      agreed.current.delete(taskId);
      if (!closed.current) sync.current(editor);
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
      if (closing && step.kind === "create") continue;
      switch (step.kind) {
        case "check": {
          const it = item(step.pos);
          if (it) tr.setNodeMarkup(it.pos, undefined, { ...it.node.attrs, checked: step.checked });
          break;
        }
        case "retitle": {
          const it = item(step.pos);
          if (!it) break;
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
          const { baseVersion, saveKey } = runs.current.get(step.taskId)!;
          sendTask(step.taskId, { detail: { detail: step.detail, baseVersion, saveKey } })
            .then(
              (copyId) => {
                // What was sent is in the 사본. Taken as what the 태스크 held, so that
                // the 태스크 is shown again, once anything typed since is sent there too.
                const last = agreed.current.get(step.taskId);
                if (copyId !== null && last) last.server = { ...last.server, detail: last.doc.detail };
              },
              () => {
                agreed.current.delete(step.taskId);
              },
            )
            .finally(countSend);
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
              agreed.current.set(taskId, { server: face, doc: face });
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
          sendTask(step.taskId, { title: step.title }).catch(forget(step.taskId));
          break;
        case "setDone":
          sendTask(step.taskId, { done: step.done }).catch(forget(step.taskId));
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
  }, [editor, known, sendsOver]);

  useEffect(() => {
    if (!editor) return;
    const answered = answer ?? [];
    showTaskStates(editor, {
      statuses: answered.flatMap(({ taskId, task }) => (task ? [[taskId, task.status] as [string, Status]] : [])),
      deleted: answered.flatMap(({ taskId, task }) => (task?.deleted ? [taskId] : [])),
    });
  }, [editor, answer]);

  // Folding is the 태스크's too (ADR-0013), settled like its other values:
  // a fold made here is not undone by an answer that predates it.
  const folds = useRef(new Map<string, Side<boolean>>());
  const showFolds = useRef(() => {});
  showFolds.current = () => {
    if (!editor) return;
    const ids: string[] = [];
    for (const { taskId, task } of answer ?? []) {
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
      // A 태스크 in the 휴지통 is sent nothing (ADR-0017); the fold stays on this screen.
      if (!task || task.deleted) return;
      const server = folds.current.get(taskId)?.server ?? !folded;
      folds.current.set(taskId, { server, doc: folded });
      updateTask({ taskId: task.id, detailFolded: folded }).catch(() => {
        folds.current.delete(taskId);
        showFolds.current();
      });
    };
    showFolds.current();
  }, [editor, answer, known, updateTask]);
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
