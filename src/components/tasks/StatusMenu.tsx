/**
 * Setting a 태스크's status from a menu (issue #69): the 3-state box, the
 * 할 일 / 진행 중 / 완료 choices every status menu shows, and the one way
 * they reach the 태스크. Each checkbox is a view of its 태스크 (ADR-0012), so
 * a status set here shows in every 노트, the 태스크 목록 and the right panel.
 */
import { useCallback, useMemo, type ReactElement } from "react";
import { useMutation } from "convex/react";
import type { OptimisticLocalStore } from "convex/browser";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { DropdownMenuRadioGroup, DropdownMenuRadioItem } from "../ui/dropdown-menu";
import { STATUSES, type Status } from "./task-groups";

/** The 3-state box of DESIGN.md 「체크박스」. */
export function StatusBox({ status }: { status: Status }): ReactElement {
  return (
    <span
      aria-hidden="true"
      className={`grid size-[18px] shrink-0 place-items-center rounded-sm border-[1.5px] group-hover/box:border-accent ${
        status === "done"
          ? "border-accent bg-accent text-on-accent"
          : status === "in_progress"
            ? "border-accent bg-canvas"
            : "border-border-strong bg-canvas"
      }`}
    >
      {status === "done" && (
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 6 9 17l-5-5" />
        </svg>
      )}
      {status === "in_progress" && <span className="size-[50%] rounded-2xs bg-accent" />}
    </span>
  );
}

/**
 * The status choices, for a dropdown or a context menu alike. `shortcut`
 * is the key that toggles 진행 중 where there is one.
 */
export function StatusRadioItems({
  status,
  onChange,
  shortcut,
}: {
  status: Status;
  onChange: (status: Status) => void;
  shortcut?: string;
}): ReactElement {
  return (
    <DropdownMenuRadioGroup value={status} onValueChange={(s: Status) => onChange(s)}>
      {STATUSES.map(({ key, label }) => (
        <DropdownMenuRadioItem key={key} value={key}>
          <StatusBox status={key} />
          {label}
          {shortcut && key === "in_progress" && (
            <kbd className="ml-auto pl-[16px] font-mono text-[11px] text-subtle">{shortcut}</kbd>
          )}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
}

/**
 * Set a 태스크's status. Every view on screen shows it before the backend
 * answers; a refused change rolls back with Convex's optimistic update.
 */
export function useSetTaskStatus(): (taskId: Id<"tasks">, status: Status) => void {
  const mutation = useMutation(api.tasks.updateStatus);
  const updateStatus = useMemo(
    () =>
      mutation.withOptimisticUpdate((store, { taskId, status }) => patchStatus(store, taskId, status)),
    [mutation],
  );
  return useCallback(
    (taskId, status) => void updateStatus({ taskId, status }).catch(() => {}),
    [updateStatus],
  );
}

/**
 * Show `status` on the 태스크 in every cached task query. A list filtered by
 * status drops a 태스크 that left the filter; one that joined it cannot be
 * added from here and shows up when the backend answers.
 */
export function patchStatus(store: OptimisticLocalStore, taskId: Id<"tasks">, status: Status): void {
  const patched = <T extends { _id: Id<"tasks">; status: Status }>(task: T): T =>
    task._id === taskId ? { ...task, status } : task;

  for (const { args, value } of store.getAllQueries(api.tasks.lookup)) {
    if (!value) continue;
    store.setQuery(
      api.tasks.lookup,
      args,
      value.map((item) => (item.task ? { ...item, task: patched(item.task) } : item)),
    );
  }
  for (const { args, value } of store.getAllQueries(api.tasks.forNote)) {
    if (value) store.setQuery(api.tasks.forNote, args, value.map(patched));
  }
  for (const { args, value } of store.getAllQueries(api.tasks.list)) {
    if (!value) continue;
    const tasks = value.map(patched);
    store.setQuery(api.tasks.list, args, args.status ? tasks.filter((task) => task.status === args.status) : tasks);
  }
}
