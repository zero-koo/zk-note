/**
 * A 태스크's 완료 조건 on its page (ADR-0023, DESIGN.md 「태스크 화면」): a
 * checklist whose items are added, reworded, checked, moved and deleted one
 * at a time. An item is not a 태스크, so none of this shows in a list but as
 * the 태스크's progress.
 */
import type { ReactElement } from "react";
import { useOutboxLock } from "~/lib/connection.tsx";
import type { Doc } from "../../../convex/_generated/dataModel.js";
import { type Criterion, criterionText } from "../../../convex/criterion.ts";
import { CRITERIA_LIMIT } from "../../../convex/limits.ts";
import { useTaskEdits } from "../drafts/use-task-edits.ts";
import { Icon } from "../layout/icons.tsx";
import { SaidAs } from "../layout/SaidAs.tsx";
import { FOCUS_RING, ROW_MENU_TRIGGER } from "../layout/ui.ts";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu.tsx";
import { NewTaskInput } from "./NewTaskInput.tsx";
import { GrowingText, ProgressBar, Section } from "./page-parts.tsx";
import { StatusBox } from "./StatusMenu.tsx";

export function Criteria({ task }: { task: Doc<"tasks"> }): ReactElement {
  const lock = useOutboxLock();
  const taskEdits = useTaskEdits();
  const edit = ({ id, text, done }: Criterion, patch: { text?: string; done?: boolean }) =>
    taskEdits.changeCriterion(task, id, { text, done }, { text, done, ...patch });
  const criteria = task.criteria ?? [];
  const met = criteria.filter(({ done }) => done).length;

  return (
    <Section
      title="완료 조건"
      count={
        criteria.length > 0 ? (
          <SaidAs label={`${criteria.length}개 중 ${met}개 체크`}>
            {met}/{criteria.length}
          </SaidAs>
        ) : undefined
      }
    >
      {criteria.length > 0 && (
        <>
          <ProgressBar label={`완료 조건 ${criteria.length}개 중 ${met}개 체크`} done={met} total={criteria.length} />
          <ul aria-label="완료 조건" className="mb-[8px] overflow-hidden rounded-xl border">
            {criteria.map((item, i) => (
              <li
                key={item.id}
                className="group flex items-start gap-[10px] border-t px-[10px] py-[9px] pointer-coarse:py-[11px] pointer-coarse:pr-[11px] pointer-coarse:pl-[13px] first:border-t-0"
              >
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={item.done}
                  aria-label={item.text}
                  onClick={() => edit(item, { done: !item.done })}
                  {...lock}
                  className={`group/box touch-target mt-[2px] grid size-[18px] shrink-0 place-items-center rounded-sm ${FOCUS_RING}`}
                >
                  <StatusBox status={item.done ? "done" : "todo"} />
                </button>
                <GrowingText
                  label={`완료 조건 고치기: ${item.text}`}
                  text={item.text}
                  onSave={({ from, to }) => edit({ ...item, text: criterionText(from) }, { text: criterionText(to) })}
                  className={`text-[14px] leading-[22px] pointer-coarse:-my-[11px] pointer-coarse:py-[11px] ${item.done ? "text-subtle" : "text-foreground"}`}
                />
                <DropdownMenu>
                  <DropdownMenuTrigger aria-label={`${item.text} 메뉴`} {...lock} className={ROW_MENU_TRIGGER}>
                    <Icon name="more" size={14} />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      disabled={i === 0}
                      onClick={() => taskEdits.moveCriterion(task, item.id, criteria[i - 1].id)}
                    >
                      <Icon name="arrowUp" size={14} className="text-muted" />
                      위로
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={i === criteria.length - 1}
                      onClick={() => taskEdits.moveCriterion(task, item.id, criteria[i + 2]?.id ?? null)}
                    >
                      <Icon name="arrowDown" size={14} className="text-muted" />
                      아래로
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onClick={() => taskEdits.changeCriterion(task, item.id, { text: item.text, done: item.done }, null)}
                      className="text-danger"
                    >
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
          field="criterion"
          of={task._id}
          onCreate={(text) =>
            taskEdits.changeCriterion(task, crypto.randomUUID(), null, { text: criterionText(text), done: false })
          }
          className="h-[40px] gap-[12px] px-[12px] text-[14px]"
        />
      )}
    </Section>
  );
}
