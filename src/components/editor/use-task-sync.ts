/**
 * Carries out `planTaskSync` for the open 노트: looks its checkboxes' 태스크
 * up, and turns each planned step into a mutation or an editor change.
 *
 * Plans run when the 태스크 answer changes (a toggle from the 태스크 list
 * shows up at once), after the 사용자 pauses typing (a title is sent once it
 * is written, not letter by letter), and when the 노트 or the page closes (a
 * toggle made just before leaving still reaches its 태스크). Editor changes made here are
 * not undoable: the 사용자 did not make them. Filling a checkbox in does not
 * change the 노트 as stored, which holds only the 태스크's id (ADR-0014).
 *
 * A change goes to the outbox, which lays it over the answers until the
 * server has it, so an edit made offline is one like any other (ADR-0026).
 * Offline the answers are what this device kept. A locked editor shows those
 * too, but sends nothing and settles on nothing, so once unlocked the 태스크
 * are seen as for the first time.
 */

import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useConnection } from "~/lib/connection.tsx";
import { type Base, baseAt, type NewTaskValues, type TrashedTask } from "~/lib/drafts/edits.ts";
import { isLocalId, type Names, nameOf, withIds } from "~/lib/drafts/names.ts";
import { taskOf } from "~/lib/drafts/overlay.ts";
import { ADOPTED_DOC } from "~/lib/editor/adopt-doc.ts";
import { type DetailCodec, detailCodec, unsentOver } from "~/lib/editor/task-detail.ts";
import { showFolded } from "~/lib/editor/task-fold.ts";
import { lockUnfilled, restoredStatuses, showTaskStates } from "~/lib/editor/task-status.ts";
import {
  type Agreed,
  type Checkbox,
  checkboxes,
  type FrozenBy,
  hasUnsent,
  isAsSettled,
  type KnownTask,
  nextRun,
  planTaskSync,
  type Side,
  settle as settleValue,
  side,
  type TaskFace,
  type TaskSyncStep,
  taskIds,
} from "~/lib/editor/task-sync.ts";
import { LINK_NAME_SYNC } from "~/lib/editor/wiki-link.ts";
import { known } from "~/lib/known.ts";
import { onWriteTyped } from "~/lib/leaving.ts";
import { noop } from "~/lib/noop.ts";
import { newestById, OverlayContext, useKeptResults, useQueryResult } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Id } from "../../../convex/_generated/dataModel.js";
import type { Status } from "../../../convex/taskStatus.ts";
import { useUnsentDetails } from "../drafts/drafts-context.ts";
import { type ShownTask, useTaskEdits } from "../drafts/use-task-edits.ts";
import { useTaskTrash } from "../tasks/trash.ts";
import { useDuplicates } from "./use-duplicates.ts";

/**
 * How long typing must pause before a checkbox's text is sent as its title.
 * A little less than the 노트 waits for (`SEND_DELAY_MS`), so that a new
 * checkbox is not saved without its 태스크 first.
 */
export const TASK_SYNC_DELAY_MS = 400;

/** The steps that change what the editor shows and not a 태스크. */
const SHOWS_ONLY: ReadonlySet<TaskSyncStep["kind"]> = new Set(["check", "retitle", "redetail", "fill"]);

/** Marks the editor changes this hook makes, so they do not schedule another plan. */
const OWN_CHANGE = "taskSync";
/** Marks the one that puts real ids in place of local ones. It changes nothing the 사용자 wrote. */
export const NEW_IDS = "newIds";

/** What a 태스크 made in the editor belongs to. */
interface MadeIn {
  noteId?: Id<"notes">;
  /** Of a 데일리 노트. */
  date?: string;
  /** The 태스크 whose detail the editor shows. */
  parent?: NewTaskValues["parent"];
  /** The one its 노트 is in. A 하위 태스크 goes by its 상위's instead. */
  project?: NewTaskValues["project"];
}

/**
 * @param isLocked  Whether the editor takes no edit yet.
 * @param canCreate  Whether a checkbox stored with no 태스크 may be made one yet. One typed here always may.
 * @returns `ids` are of the 태스크 in the editor. `isTextWaiting` says that something typed on their checkboxes may not
 *   have gone to the outbox yet. `isAllLive` tells whether the server has said what each 태스크 in the editor is now, and `isAllShown` whether
 *   it or this device has.
 */
export function useTaskSync(
  editor: Editor | null,
  madeIn: MadeIn,
  { isLocked, canCreate }: { isLocked: boolean; canCreate: boolean },
): { ids: readonly string[]; isTextWaiting: boolean; isAllLive: () => boolean; isAllShown: () => boolean } {
  const updateTask = useMutation(api.tasks.update);
  const taskEdits = useTaskEdits();
  const [unsentDetails, unsentDetail] = useUnsentDetails();
  const { isConfirmed, isOffline } = useConnection();
  const { names } = useContext(OverlayContext);

  // Serialized so an edit that keeps the same ids does not restart the query.
  const [idKey, setIdKey] = useState("[]");
  const ids = useMemo(() => JSON.parse(idKey) as string[], [idKey]);
  const found = useQueryResult(api.tasks.lookup, ids.length > 0 ? { taskIds: ids } : "skip");
  const isLive = found.value !== undefined && !found.isFromDevice && !found.isAwaited;
  // With the server's on its way, an old answer would look like a change made
  // elsewhere, and undo one made here.
  const whole = isLive || isLocked ? found.value : undefined;
  // An edit made offline can leave a set of 태스크 this device never looked up as one.
  const kept = useKeptResults(api.tasks.lookup, (isLocked || isOffline) && whole === undefined && ids.length > 0);
  const answer = useMemo(() => whole ?? (kept.length > 0 ? pickKept(ids, kept) : undefined), [whole, kept, ids]);
  const codec = useMemo(() => (editor ? detailCodec(editor) : null), [editor]);
  const knownTasks = useMemo(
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

  const duplicateFor = useDuplicates(knownTasks.values());

  const agreed = useRef(new Map<string, Agreed>());
  // The 태스크 whose text in the editor is theirs alone, and goes when they
  // are gone: this device kept it and the server has yet to say it has them,
  // or they are in the 휴지통, or it is as it was settled here (ADR-0060).
  const lent = useRef(new Set<string>());
  // Per 태스크, the run the next edit of its detail here belongs to.
  const runs = useRef(new Map<string, Base>());
  const [isTextWaiting, setIsTextWaiting] = useState(false);
  // The same, for a page that goes before the next render.
  const textWaits = useRef(false);
  const setTextWaits = useCallback((waits: boolean) => {
    textWaits.current = waits;
    setIsTextWaiting(waits);
  }, []);
  const sync = useRef<(shownIn: Editor, isLeaving?: boolean) => void>(noop);
  sync.current = (shownIn, isLeaving) => {
    const details = detailCodec(shownIn);
    if (putNewIds(shownIn, names)) {
      const named = <T>(map: Map<string, T>, then: (value: T) => T = (value) => value) =>
        new Map([...map].map(([id, value]) => [nameOf(names, id), then(value)]));
      const face = (old: TaskFace) => ({ ...old, detail: withIds(old.detail, (id) => nameOf(names, id)) });
      agreed.current = named(agreed.current, (last) => ({ ...last, server: face(last.server), doc: face(last.doc) }));
      runs.current = named(runs.current);
      folds.current = named(folds.current);
      lent.current = new Set([...lent.current].map((id) => nameOf(names, id)));
    }
    // A detail not sent yet, from this view or another, stands for the
    // 태스크's, which is still the old one.
    const current = new Map(knownTasks);
    const items = checkboxes(shownIn.state.doc, details.write);
    for (const [id, task] of knownTasks) {
      const unsent = task && unsentDetail(task.id);
      if (unsent) {
        const detail = details.write(details.read(unsentOver(unsent.doc, task.detail ?? "")));
        current.set(id, { ...task, detail, frozen: task.frozen ?? frozenBy(details, { detail: unsent.doc }) });
      }
      if (isTextTheirs(id, task, items)) {
        lent.current.add(id);
      } else if (task && isLive) {
        lent.current.delete(id);
      }
    }
    // A new 태스크 asks anew for all of them. There may be no later plan to
    // have that answer, so each goes by what this 노트 last saw of it.
    if (isLeaving) {
      for (const [id, { server, status }] of agreed.current) {
        if (!knownTasks.has(id)) {
          current.set(id, { id: id as Id<"tasks">, ...server, status, frozen: null });
        }
      }
    }
    const plan = planTaskSync(items, current, agreed.current, restoredStatuses(shownIn.state));
    // First, so that what is sent below has the ids of the 태스크 made.
    if (!isLocked && make(shownIn, plan.steps)) {
      return sync.current(shownIn, isLeaving);
    }
    if (isLocked) {
      plan.agreed.clear();
    }
    for (const [id, { server, doc }] of plan.agreed) {
      // Unanswered, its detail is still from the run it was.
      if (!knownTasks.has(id)) {
        continue;
      }
      const last = agreed.current.get(id);
      const run = runs.current.get(id);
      const held = unsentDetail(id)?.base ?? baseAt(knownTasks.get(id)?.detailVersion ?? 0);
      runs.current.set(id, nextRun(last && run ? { ...side(last, "detail"), run } : null, server.detail, doc.detail, held));
    }
    agreed.current = plan.agreed;

    const shownTask = (taskId: Id<"tasks">, before: Partial<ShownTask> = {}): ShownTask => {
      const { title, status } = known(current.get(taskId), "the 태스크 of a step");
      return { _id: taskId, title, status, ...before };
    };

    const { tr } = shownIn.state;
    // Positions come from the document as planned; earlier retitles shift them.
    // A checkbox inside detail an earlier step replaced is gone; the next
    // plan sees the one that took its place.
    const item = (pos: number) => {
      const mapped = tr.mapping.mapResult(pos);
      const node = mapped.deleted ? null : tr.doc.nodeAt(mapped.pos);
      return node?.type.name === "taskItem"
        ? { pos: mapped.pos, node, line: known(node.firstChild, "the line of a checkbox") }
        : null;
    };
    for (const step of plan.steps) {
      if (isLocked && !SHOWS_ONLY.has(step.kind)) {
        continue;
      }
      switch (step.kind) {
        case "check": {
          const it = item(step.pos);
          if (it) {
            tr.setNodeMarkup(it.pos, undefined, { ...it.node.attrs, checked: step.checked });
          }
          break;
        }
        case "retitle": {
          const it = item(step.pos);
          if (!it) {
            break;
          }
          if (!isLive && it.line.content.size === 0) {
            lent.current.add(it.node.attrs.taskId);
          }
          // The line is the item's first child; its content starts two past the item.
          const from = it.pos + 2;
          const text = step.title === "" ? [] : shownIn.schema.text(step.title);
          tr.replaceWith(from, from + it.line.content.size, text);
          break;
        }
        case "redetail": {
          const it = item(step.pos);
          if (!it) {
            break;
          }
          const from = it.pos + 1 + it.line.nodeSize;
          tr.replaceWith(from, it.pos + it.node.nodeSize - 1, details.read(step.detail));
          break;
        }
        case "fill": {
          const it = item(step.pos);
          if (it) {
            tr.setNodeMarkup(it.pos, undefined, { ...it.node.attrs, filled: true });
          }
          break;
        }
        case "setDetail": {
          // What is sent counts as seen: refused, it gives way to what the 태스크 holds.
          const settled = agreed.current.get(step.taskId);
          if (settled) {
            settled.server = { ...settled.server, detail: step.detail };
          }
          taskEdits.saveDetail(
            shownTask(step.taskId),
            step.detail,
            known(runs.current.get(step.taskId), "the run of a detail"),
          );
          break;
        }
        case "create":
          // One that has to wait still.
          break;
        case "rename":
          taskEdits.rename(shownTask(step.taskId, { title: step.from }), step.title);
          break;
        case "setStatus":
          taskEdits.setStatus(shownTask(step.taskId, { status: step.from }), step.to, duplicateFor(step));
          break;
      }
    }
    // What is typed on a checkbox whose 태스크 is still being looked up waits for that.
    if (isLeaving || taskIds(shownIn.state.doc).every((id) => knownTasks.has(id))) {
      setTextWaits(false);
    }
    if (!tr.docChanged || shownIn.isDestroyed) {
      return;
    }
    dispatchOwn(shownIn, tr);
    // A detail shown here brings checkboxes of its own, unfilled. When their
    // 태스크 are known already, no new answer will come to fill them.
    const unfilled = checkboxes(shownIn.state.doc, details.write).some(
      (c) => !c.filled && c.taskId !== null && knownTasks.has(c.taskId),
    );
    if (unfilled) {
      sync.current(shownIn, isLeaving);
    }
  };

  /** Whether nobody has written on the checkboxes of a 태스크 in the 휴지통, or gone, what it does not have. */
  const isTextTheirs = (id: string, task: KnownTask, items: readonly Checkbox[]) =>
    task ? task.frozen === "deleted" : isAsSettled(items, id, agreed.current.get(id));

  /** Whether something written on a checkbox under the one at `pos` is not sent yet. */
  const hasUnsentUnder = (shownIn: Editor, pos: number) => {
    const { doc } = shownIn.state;
    const end = pos + checkboxAt(doc, pos).nodeSize;
    return checkboxes(doc, detailCodec(shownIn).write).some(
      (c) => c.pos > pos && c.pos < end && hasUnsent(c, agreed.current.get(c.taskId ?? "")),
    );
  };

  /**
   * Makes each checkbox that is to be one a 태스크, and puts its id on it.
   * Returns whether anything changed. A checkbox and its copies are one 태스크.
   */
  function make(shownIn: Editor, steps: readonly TaskSyncStep[]): boolean {
    const { tr } = shownIn.state;
    for (const step of steps) {
      if (step.kind !== "create") {
        continue;
      }
      const items = step.positions.flatMap((pos) => tr.doc.nodeAt(pos) ?? []);
      // The server has no such 태스크 any more. Left in, what was shown of it
      // would be made into a new one. What is written there after this is new.
      // But not while a checkbox under it holds what was not sent: that goes only with the checkbox it is on.
      if (
        items.some(({ attrs }) => lent.current.has(attrs.taskId)) &&
        !step.positions.some((pos) => hasUnsentUnder(shownIn, pos))
      ) {
        for (const pos of [...step.positions].reverse()) {
          const { nodeSize: size, attrs } = checkboxAt(tr.doc, pos);
          tr.replaceWith(pos + 1, pos + size - 1, shownIn.schema.nodes.paragraph.create());
          lent.current.delete(attrs.taskId);
          agreed.current.delete(attrs.taskId);
        }
        break;
      }
      if (!(canCreate || items.every(({ attrs }) => attrs.taskId === null && !attrs.waits))) {
        continue;
      }
      const { _id: taskId } = makeTask(tr.doc, step.positions[0], step);
      for (const pos of step.positions) {
        tr.setNodeMarkup(pos, undefined, { ...checkboxAt(tr.doc, pos).attrs, taskId, filled: true, waits: false });
      }
    }
    if (tr.docChanged) {
      dispatchOwn(shownIn, tr);
    }
    return tr.docChanged;
  }

  /** Makes the checkbox at `pos` a 태스크 with what it shows. Its id has yet to be put on it. */
  function makeTask(doc: ProseMirrorNode, pos: number, { title, done, detail: shown }: TaskFace): TrashedTask {
    const status = done ? "done" : "todo";
    // The 태스크 of a checkbox under it is made after it, and the detail that shows that one is sent then.
    const isWhole = !checkboxAt(doc, pos).content.content.some((block) => hasNewCheckbox(block));
    const detail = isWhole ? shown : "";
    const parent = parentAt(doc, pos) ?? madeIn.parent;
    const { noteId: linkedNoteId, date: linkedDate } = madeIn;
    const task: NewTaskValues = {
      ...{ title, status, linkedNoteId, linkedDate, parent },
      ...(parent === undefined && { project: madeIn.project }),
      ...(detail !== "" && { detail }),
    };
    const taskId = taskEdits.make(task);
    const face = { title, done, detail };
    agreed.current.set(taskId, { server: face, doc: face, status });
    runs.current.set(taskId, baseAt(0));
    return taskOf({ kind: "newTask", taskId, task, at: Date.now() });
  }

  // The block menu makes 태스크 of its own and moves some to the 휴지통, undo included.
  const { trash, restore } = useTaskTrash();
  useEffect(() => {
    if (!editor || editor.isDestroyed) {
      return;
    }
    const { blockMenu } = editor.storage;
    blockMenu.onTrash = (task, to) => (to ? trash(task) : restore(task));
    blockMenu.makeTask = (doc, pos) => {
      if (checkboxAt(doc, pos).attrs.waits && !canCreate) {
        return null;
      }
      const box = checkboxes(doc, detailCodec(editor).write).find((checkbox) => checkbox.pos === pos);
      return box && box.title !== "" ? makeTask(doc, pos, { title: box.title, done: box.checked, detail: box.detail }) : null;
    };
  });

  useEffect(() => {
    if (!editor) {
      return;
    }
    const trackIds = () => setIdKey(JSON.stringify(taskIds(editor.state.doc)));
    // Opening plans once, from the effect below.
    trackIds();
    const onUpdate = (transaction: Transaction) => {
      trackIds();
      const isEdit = ![OWN_CHANGE, ADOPTED_DOC, LINK_NAME_SYNC].some((mark) => transaction.getMeta(mark));
      if (isEdit && editor.isEditable && changesTask(transaction)) {
        setTextWaits(true);
      }
    };
    const stop = whenTypingPauses(editor, OWN_CHANGE, () => sync.current(editor), onUpdate);
    // After the plan `whenTypingPauses` makes then, which leaves what waits for its 태스크 to be looked up.
    const stopLeaving = onWriteTyped(() => {
      if (textWaits.current) {
        sync.current(editor, true);
      }
    });
    return () => {
      stop();
      stopLeaving();
      sync.current(editor, true);
    };
  }, [editor, setTextWaits]);

  useEffect(() => {
    if (editor && !editor.view.composing) {
      sync.current(editor);
    }
  }, [editor, knownTasks, unsentDetails, isLocked, canCreate, names]);

  // While the server's answer is on its way, a checkbox is filled in before anyone could write in it.
  useEffect(() => {
    if (editor) {
      lockUnfilled(editor, !isLocked && isOffline);
    }
  }, [editor, isLocked, isOffline]);

  useEffect(() => {
    // A new 태스크 asks anew for all of them. What the last answer showed stays
    // meanwhile: a detail unfolding above the caret breaks Hangul on Android.
    if (!(editor && answer)) {
      return;
    }
    const details = detailCodec(editor);
    showTaskStates(editor, {
      statuses: answer.flatMap(({ taskId, task }) => (task ? [[taskId, task.status] as [string, Status]] : [])),
      frozen: answer.flatMap(({ taskId, task }) => {
        const by = task && (frozenBy(details, task) ?? frozenBy(details, { detail: unsentDetails.get(taskId)?.doc }));
        return by ? [[taskId, by] as [string, FrozenBy]] : [];
      }),
    });
  }, [editor, answer, unsentDetails]);

  // Folding is the 태스크's too (ADR-0013), settled like its other values:
  // a fold made here is not undone by an answer that predates it.
  const folds = useRef(new Map<string, Side<boolean>>());
  const showFolds = useRef(noop);
  showFolds.current = () => {
    // Stays as it is until the answer comes, as the statuses do.
    if (!(editor && answer)) {
      return;
    }
    const folded: string[] = [];
    for (const { taskId, task } of answer) {
      if (!task) {
        continue;
      }
      const last = folds.current.get(taskId);
      const shown = last ? settleValue(undefined, task.detailFolded, last).shown : task.detailFolded;
      folds.current.set(taskId, { server: task.detailFolded, doc: shown });
      if (shown) {
        folded.push(taskId);
      }
    }
    showFolded(editor, folded);
  };
  useEffect(() => {
    if (!editor) {
      return;
    }
    editor.storage.taskFold.onFold = (taskId, folded) => {
      const task = knownTasks.get(taskId);
      // A frozen 태스크 is sent nothing (ADR-0017); the fold stays on this screen.
      // So does one made before the server accepted the session: a fold is not worth an edit kept for it.
      if (!task || task.frozen || isLocked || !isConfirmed) {
        return;
      }
      const server = folds.current.get(taskId)?.server ?? !folded;
      folds.current.set(taskId, { server, doc: folded });
      // Nor is one of a 태스크 the server has not made yet.
      if (isLocalId(task.id)) {
        return;
      }
      updateTask({ taskId: task.id, detailFolded: folded }).catch(() => {
        folds.current.delete(taskId);
        showFolds.current();
      });
    };
    showFolds.current();
  }, [editor, answer, knownTasks, updateTask, isLocked, isConfirmed]);

  // The editor is asked, since it may show other 태스크 than when this rendered.
  const knowsAll = (hasAnswer: boolean) =>
    editor !== null && JSON.stringify(taskIds(editor.state.doc)) === idKey && (ids.length === 0 || hasAnswer);
  return {
    ids,
    isTextWaiting,
    isAllLive: () => knowsAll(isLive),
    isAllShown: () => knowsAll(ids.every((id) => knownTasks.has(id))),
  };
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
 * were made by a sync and do not schedule one. A page about to close waits for
 * neither. Returns a function that stops listening.
 */
export function whenTypingPauses(
  editor: Editor,
  ownChange: string,
  sync: () => void,
  onEveryUpdate: (transaction: Transaction) => void = noop,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      if (editor.view.composing) {
        schedule();
      } else {
        sync();
      }
    }, TASK_SYNC_DELAY_MS);
  };
  const onUpdate = ({ transaction }: { transaction: Transaction }) => {
    onEveryUpdate(transaction);
    if (!transaction.getMeta(ownChange)) {
      schedule();
    }
  };
  editor.on("update", onUpdate);
  const stopWriting = onWriteTyped(() => {
    if (timer === undefined) {
      return;
    }
    clearTimeout(timer);
    timer = undefined;
    sync();
  });
  return () => {
    stopWriting();
    clearTimeout(timer);
    editor.off("update", onUpdate);
  };
}

/** Whether `transaction` changes what a checkbox shows of its 태스크, which no body holds. */
function changesTask(transaction: Transaction): boolean {
  const range = transaction.changedRange();
  let isFound = false;
  if (range) {
    transaction.doc.nodesBetween(range.from, range.to, ({ type, attrs }) => {
      isFound ||= type.name === "taskItem" && attrs.taskId !== null;
      return !isFound;
    });
  }
  return isFound;
}

function dispatchOwn(editor: Editor, tr: Transaction): void {
  editor.view.dispatch(tr.setMeta("addToHistory", false).setMeta(OWN_CHANGE, true));
}

/** Why a 태스크, or one with this unsent detail, takes no change here. */
function frozenBy(codec: DetailCodec, { deleted, detail }: { deleted?: boolean; detail?: string }): FrozenBy | null {
  if (deleted) {
    return "deleted";
  }
  return detail !== undefined && !codec.knows(detail) ? "unknown" : null;
}

const checkboxAt = (doc: ProseMirrorNode, pos: number): ProseMirrorNode =>
  known(doc.nodeAt(pos), "the checkbox to be a 태스크");

const hasNewCheckbox = (node: ProseMirrorNode): boolean =>
  (node.type.name === "taskItem" && node.attrs.taskId === null) || node.children.some(hasNewCheckbox);

/** The 태스크 whose detail the checkbox at `pos` is in, as the editor shows it. */
function parentAt(doc: ProseMirrorNode, pos: number): NewTaskValues["parent"] {
  const at = doc.resolve(pos);
  for (let { depth } = at; depth > 0; depth--) {
    const { type, attrs, firstChild } = at.node(depth);
    if (type.name !== "taskItem" || !attrs.taskId) {
      continue;
    }
    return { id: attrs.taskId, title: firstChild?.textContent ?? "", status: attrs.checked ? "done" : "todo" };
  }
}

const ID_ATTRS = new Map([
  ["taskItem", "taskId"],
  ["wikiLink", "noteId"],
  ["attachment", "attachmentId"],
]);

/** Puts the real id of each 태스크, 노트 and 첨부 in place of its local one. Returns whether there was any. */
function putNewIds(editor: Editor, names: Names): boolean {
  if (names.size === 0) {
    return false;
  }
  const { tr } = editor.state;
  tr.doc.descendants((node, pos) => {
    const attr = ID_ATTRS.get(node.type.name);
    const id = attr && node.attrs[attr];
    if (id && names.has(id)) {
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, [attr]: names.get(id) }, node.marks);
    }
  });
  if (tr.docChanged) {
    dispatchOwn(editor, tr.setMeta(NEW_IDS, true));
  }
  return tr.docChanged;
}
