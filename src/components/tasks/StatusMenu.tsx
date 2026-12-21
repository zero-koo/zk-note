/**
 * Setting a 태스크's status from a menu (issue #69): the box of each of the
 * six statuses (ADR-0018), the choices every status menu shows, and the one
 * way they reach the 태스크. 안 하기로 함 from a menu closes it as
 * not_planned; the 태스크 page alone also closes one as a 중복. Each checkbox is a view of its 태스크 (ADR-0012), so
 * a status set here shows in every 노트, the 태스크 목록 and the right panel.
 */
import { useCallback, useMemo, type ReactElement } from "react";
import { useMutation } from "convex/react";
import type { OptimisticLocalStore } from "convex/browser";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { DropdownMenuRadioGroup, DropdownMenuRadioItem } from "../ui/dropdown-menu";
import type { Status } from "../../../convex/taskStatus";
import { STATUS_OPTIONS } from "./labels";

/** How each status's box is drawn (DESIGN.md 「체크박스」): the box itself, then what sits in it. */
const BOX: Record<Status, { box: string; mark?: "check" | "cross" | "dot" | "hole" }> = {
  draft: { box: "border-dashed border-border-strong bg-canvas" },
  todo: { box: "border-border-strong bg-canvas" },
  in_progress: { box: "border-accent bg-canvas", mark: "dot" },
  in_review: { box: "border-accent bg-accent", mark: "hole" },
  done: { box: "border-accent bg-accent text-on-accent", mark: "check" },
  canceled: { box: "border-subtle bg-subtle text-canvas", mark: "cross" },
};

const MARK_PATH = { check: "M20 6 9 17l-5-5", cross: "M18 6 6 18M6 6l12 12" };

/** The box of DESIGN.md 「체크박스」, one look per status. `sm` is the right panel's 12px box. */
export function StatusBox({ status, size = "md" }: { status: Status; size?: "md" | "sm" }): ReactElement {
  const { box, mark } = BOX[status];
  return (
    <span
      aria-hidden="true"
      data-status={status}
      className={`grid shrink-0 place-items-center border-[1.5px] group-hover/box:border-accent ${
        size === "sm" ? "size-[12px] rounded-xs" : "size-[18px] rounded-sm"
      } ${box}`}
    >
      {(mark === "check" || mark === "cross") && (
        <svg
          width={size === "sm" ? 8 : 12}
          height={size === "sm" ? 8 : 12}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d={MARK_PATH[mark]} />
        </svg>
      )}
      {mark === "dot" && <span className="size-[50%] rounded-2xs bg-accent" />}
      {mark === "hole" && <span className="size-[40%] rounded-2xs bg-canvas" />}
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
      {STATUS_OPTIONS.map(({ key, label }) => (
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
  for (const { args, value } of store.getAllQueries(api.tasks.get)) {
    if (!value) continue;
    store.setQuery(api.tasks.get, args, {
      ...value,
      task: patched(value.task),
      parent: value.parent && patched(value.parent),
      blockers: value.blockers.map(patched),
      children: value.children.map(patched),
    });
  }
}
