/**
 * A 태스크's 완료 조건 on its page (ADR-0023, DESIGN.md 「태스크 화면」): a
 * checklist whose items are added, reworded, checked, moved and deleted one
 * at a time. An item is not a 태스크, so none of this shows in a list but as
 * the 태스크's progress.
 */
import type { ReactElement } from "react";
import { useMutation } from "convex/react";
import type { OptimisticLocalStore } from "convex/browser";
import { api } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { dropCriterion, editCriterion, moveCriterion, type Criterion } from "../../../convex/criterion";
import { CRITERIA_LIMIT } from "../../../convex/limits";
import { useEditLock } from "~/lib/connection";
import { Icon } from "../layout/icons";
import { FOCUS_RING, ROW_MENU_TRIGGER } from "../layout/ui";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { NewTaskInput } from "./NewTaskInput";
import { GrowingText, ProgressBar, Section } from "./page-parts";
import { StatusBox } from "./StatusMenu";

export function Criteria({ task }: { task: Doc<"tasks"> }): ReactElement {
  const lock = useEditLock();
  const change = useChangeCriteria(task._id);
  const criteria = task.criteria ?? [];
  const met = criteria.filter(({ done }) => done).length;

  return (
    <Section title="완료 조건" count={criteria.length > 0 ? `${met}/${criteria.length}` : undefined}>
      {criteria.length > 0 && (
        <>
          <ProgressBar label={`완료 조건 ${criteria.length}개 중 ${met}개 체크`} done={met} total={criteria.length} />
          <ul aria-label="완료 조건" className="mb-[8px] overflow-hidden rounded-xl border">
            {criteria.map((item, i) => (
              <li key={item.id} className="group flex items-start gap-[10px] border-t px-[10px] py-[9px] first:border-t-0">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={item.done}
                  aria-label={item.text}
                  onClick={() => change.edit(item.id, { done: !item.done })}
                  {...lock}
                  className={`group/box mt-[2px] grid size-[18px] shrink-0 place-items-center rounded-sm ${FOCUS_RING}`}
                >
                  <StatusBox status={item.done ? "done" : "todo"} />
                </button>
                <GrowingText
                  label={`완료 조건 고치기: ${item.text}`}
                  text={item.text}
                  onSave={(text) => {
                    if (text !== item.text) change.edit(item.id, { text });
                  }}
                  className={`text-[14px] leading-[22px] ${item.done ? "text-subtle" : "text-foreground"}`}
                />
                <DropdownMenu>
                  <DropdownMenuTrigger aria-label={`${item.text} 메뉴`} {...lock} className={ROW_MENU_TRIGGER}>
                    <Icon name="more" size={14} />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem disabled={i === 0} onClick={() => change.move(item.id, criteria[i - 1].id)}>
                      <Icon name="arrowUp" size={14} className="text-muted" />
                      위로
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={i === criteria.length - 1}
                      onClick={() => change.move(item.id, criteria[i + 2]?.id ?? null)}
                    >
                      <Icon name="arrowDown" size={14} className="text-muted" />
                      아래로
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => change.remove(item.id)} className="text-danger">
                      <Icon name="trash" size={14} />
                      지우기
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            ))}
          </ul>
        </>
      )}
      {criteria.length < CRITERIA_LIMIT && (
        <NewTaskInput
          label="완료 조건 추가"
          onCreate={change.add}
          className="h-[40px] gap-[12px] px-[12px] text-[14px]"
        />
      )}
    </Section>
  );
}

/** The changes to a 태스크's 완료 조건. All but a new item show before the backend answers. */
function useChangeCriteria(taskId: Id<"tasks">) {
  const add = useMutation(api.criteria.add);
  const update = useMutation(api.criteria.update).withOptimisticUpdate((store, { taskId, id, ...patch }) =>
    showCriteria(store, taskId, (list) => editCriterion(list, id, patch)),
  );
  const move = useMutation(api.criteria.move).withOptimisticUpdate((store, { taskId, id, beforeId }) =>
    showCriteria(store, taskId, (list) => moveCriterion(list, id, beforeId)),
  );
  const remove = useMutation(api.criteria.remove).withOptimisticUpdate((store, { taskId, id }) =>
    showCriteria(store, taskId, (list) => dropCriterion(list, id)),
  );
  return {
    add: (text: string) => void add({ taskId, text }).catch(() => {}),
    edit: (id: string, patch: { text?: string; done?: boolean }) => void update({ taskId, id, ...patch }).catch(() => {}),
    move: (id: string, beforeId: string | null) => void move({ taskId, id, beforeId }).catch(() => {}),
    remove: (id: string) => void remove({ taskId, id }).catch(() => {}),
  };
}

function showCriteria(
  store: OptimisticLocalStore,
  taskId: Id<"tasks">,
  change: (list: readonly Criterion[]) => Criterion[],
): void {
  const page = store.getQuery(api.tasks.get, { taskId });
  if (!page) return;
  let criteria: Criterion[];
  try {
    criteria = change(page.task.criteria ?? []);
  } catch {
    // An item gone since it was drawn: the backend refuses the change too.
    return;
  }
  store.setQuery(api.tasks.get, { taskId }, { ...page, task: { ...page.task, criteria } });
}
