/**
 * The selected day (issue #81): its 데일리 노트, the 태스크 due on it, and a
 * line that makes one due that day. The 캘린더 screen's right panel shows it,
 * and on mobile the sheet does. Checking a 태스크 here changes the 태스크, as
 * in the 태스크 목록 (ADR-0012). One can be dragged to another day from here
 * too, and its button does the same without a drag.
 */

import { Link } from "@tanstack/react-router";
import { type ReactElement, useRef, useState } from "react";
import { useTaskEdits } from "~/components/drafts/use-task-edits.ts";
import { Icon } from "~/components/layout/icons.tsx";
import { Bar, barWidth, Loading, WHEN_CONNECTED } from "~/components/layout/loading.tsx";
import { SaidAs } from "~/components/layout/SaidAs.tsx";
import { FOCUS_RING, ROW_MENU_TRIGGER } from "~/components/layout/ui.ts";
import { ProjectName } from "~/components/projects/ProjectIcon.tsx";
import { useProjectOf } from "~/components/projects/use-project-of.ts";
import { dayLabel } from "~/components/sidebar/day-label.ts";
import { DayForm } from "~/components/tasks/MoveOverdue.tsx";
import { NewTaskInput } from "~/components/tasks/NewTaskInput.tsx";
import { CheckButton, checkedOf, StatusBox } from "~/components/tasks/status-menu.tsx";
import { FIRST_DUE_DATE } from "~/components/tasks/task-groups.ts";
import { EditLock, useConnection, useOutboxLock } from "~/lib/connection.tsx";
import { fillTasks } from "~/lib/editor/task-refs.ts";
import { localDate } from "~/lib/local-date.ts";
import { useQuery } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Id } from "../../../convex/_generated/dataModel.js";
import { docTaskIds, docText, parseDoc } from "../../../convex/noteDoc.ts";
import { isClosed } from "../../../convex/taskStatus.ts";
import { useNewIds } from "../drafts/new-ids.ts";
import { Popover, PopoverContent } from "../ui/popover.tsx";
import { DayEvents } from "./DayEvents.tsx";
import { type CalendarTask, useMonthData, useOpenDay, useSelectedDay } from "./use-calendar.ts";
import type { DayMoves } from "./use-day-moves.ts";

/** More than two lines of the note card hold. */
const PREVIEW_CHARS = 200;
const PREVIEW_TASKS = 10;

interface DayDetailProps {
  /** The day whose month the grid beside it has read. */
  monthDay: string;
  moves: DayMoves;
}

export function DayDetail(props: DayDetailProps): ReactElement {
  const [selected] = useSelectedDay();
  return (
    <EditLock on={useMonthData(props.monthDay).isFromDevice}>
      <SelectedDay selected={selected} {...props} />
    </EditLock>
  );
}

function SelectedDay({ selected, monthDay, moves }: DayDetailProps & { selected: string }): ReactElement {
  const { dragged, onPointerDown } = moves.drag;
  const { keyOf } = useNewIds();
  const { days } = useMonthData(monthDay);
  const day = days?.get(selected);
  const tasks = days && [...(day?.open ?? []), ...(day?.closed ?? [])];
  const numbers = new Map(useQuery(api.tasks.list, { dueDate: selected })?.map((task) => [task._id, task.number]));
  const projectOf = useProjectOf();
  const projects = useQuery(api.projects.list, {});
  const taskEdits = useTaskEdits();
  const lock = useOutboxLock();
  const { isOffline } = useConnection();

  return (
    <section aria-label="선택한 날" className="flex flex-col gap-[28px] text-[13px] leading-normal mobile:gap-[16px]">
      <div className="flex flex-col gap-[10px]">
        <h2 className="flex items-center gap-[8px] text-[16px] font-semibold text-foreground">
          {dayLabel(selected, "long")}
          {selected === localDate(new Date()) && (
            <span className="rounded-sm bg-accent-subtle px-[6px] py-[1px] text-[12px] text-accent-fg">오늘</span>
          )}
        </h2>
        {tasks !== undefined && (projects !== undefined || isOffline) && (
          <NoteCard date={selected} noteId={day?.note?._id ?? null} />
        )}
      </div>
      {/* A 프로젝트's name is a line of its own, so it comes with its 태스크. */}
      {(tasks === undefined || projects === undefined) && !isOffline ? (
        <Loading>
          <DayShape />
        </Loading>
      ) : (
        <section aria-label="이날이 기한인 태스크">
          <h3 className="mb-[10px] text-[12px] font-semibold text-subtle">
            이날이 기한인 태스크
            {tasks !== undefined && tasks.length > 0 && (
              <SaidAs className="ml-[6px] font-medium tabular-nums" label={`${tasks.length}개 중 ${day?.open.length}개 남음`}>
                {day?.open.length}/{tasks.length} 남음
              </SaidAs>
            )}
          </h3>
          {tasks === undefined && <p className="text-subtle">{WHEN_CONNECTED}</p>}
          {tasks?.length === 0 && <p className="text-subtle">이날이 기한인 태스크가 없습니다</p>}
          {tasks !== undefined && tasks.length > 0 && (
            <ul aria-label="이날이 기한인 태스크">
              {tasks.map((task) => {
                const done = isClosed(task.status);
                const number = numbers.get(task._id);
                const project = projectOf(task.projectId);
                return (
                  <li
                    key={keyOf(task._id)}
                    onPointerDown={onPointerDown && ((event) => onPointerDown(event, task))}
                    className={`group flex items-start gap-[8px] py-[4px] select-none [-webkit-touch-callout:none] mobile:py-[7px] pointer-coarse:py-[12px] pointer-coarse:mobile:py-[12px] mobile:text-[14px] ${
                      dragged?.taskId === task._id ? "opacity-40" : ""
                    }`}
                  >
                    <CheckButton
                      checked={checkedOf(task.status)}
                      label={task.title}
                      onPress={() => taskEdits.toggle(task)}
                      lock={lock}
                      className="mt-[1px] size-[18px] shrink-0"
                    >
                      <StatusBox status={task.status} />
                    </CheckButton>
                    <span className="min-w-0 flex-1">
                      <span className={`block break-words ${done ? "text-subtle line-through" : "text-foreground"}`}>
                        {task.title}
                      </span>
                      {task.dueTime !== undefined && (
                        <span className="block text-[12px] text-muted tabular-nums">{task.dueTime}</span>
                      )}
                      {project && <ProjectName project={project} />}
                    </span>
                    {number !== undefined && (
                      <Link
                        to="/tasks/$taskId"
                        params={{ taskId: task._id }}
                        title="태스크 화면 열기"
                        draggable={false}
                        className={`touch-target shrink-0 pointer-coarse:mr-[17px] rounded-sm text-[12px] leading-[20px] tabular-nums text-subtle hover:text-foreground hover:underline mobile:hidden ${FOCUS_RING}`}
                      >
                        #{number}
                      </Link>
                    )}
                    <MoveButton task={task} onMove={moves.move} />
                  </li>
                );
              })}
            </ul>
          )}
          <NewTaskInput
            key={selected}
            field="dayTask"
            of={selected}
            label={`새 태스크 · ${dayLabel(selected, "none")} 기한`}
            readsDue={true}
            onCreate={(title, due = { dueDate: selected }) => taskEdits.make({ title, ...due })}
            className="mt-[8px] h-[32px] gap-[8px] px-[10px] text-[13px] mobile:h-[40px] mobile:text-[14px]"
          />
        </section>
      )}
      {/* Last, so that nothing moves as they come from Google. */}
      <DayEvents day={selected} monthDay={monthDay} />
    </section>
  );
}

function MoveButton({ task, onMove }: { task: CalendarTask; onMove: DayMoves["move"] }): ReactElement {
  const lock = useOutboxLock();
  const anchor = useRef<HTMLButtonElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <button
        ref={anchor}
        type="button"
        aria-label={`${task.title} 다른 날로 옮기기`}
        title="다른 날로 옮기기"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        data-popup-open={isOpen ? "" : undefined}
        onClick={() => setIsOpen(true)}
        {...lock}
        className={`${ROW_MENU_TRIGGER} -my-[1px]`}
      >
        <Icon name="calendar" size={14} />
      </button>
      <Popover open={isOpen} onOpenChange={setIsOpen}>
        <PopoverContent anchor={anchor} align="end" aria-label="다른 날로 옮기기" className="w-auto p-[12px]">
          <DayForm
            label="옮길 날"
            button="옮기기"
            min={FIRST_DUE_DATE}
            initial={task.dueDate}
            onPick={(day) => {
              setIsOpen(false);
              onMove(task, day);
            }}
          />
        </PopoverContent>
      </Popover>
    </>
  );
}

function DayShape(): ReactElement {
  return (
    <div className="-mt-[18px] flex flex-col gap-[28px] mobile:-mt-[6px] mobile:gap-[16px]">
      <div className="h-[82px] rounded-lg border" />
      <div>
        <div className="mb-[10px] flex h-[18px] items-center">
          <Bar className="w-[120px]" />
        </div>
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex h-[28px] items-center gap-[8px] mobile:h-[34px] pointer-coarse:h-[44px]">
            <Bar className="size-[18px]" />
            <Bar className={barWidth(i)} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** `noteId` is null for a day without a 데일리 노트. */
function NoteCard({ date, noteId }: { date: string; noteId: Id<"notes"> | null }): ReactElement {
  const openDay = useOpenDay();
  const preview = useNotePreview(noteId);
  const lock = useOutboxLock();

  return (
    <button
      type="button"
      onClick={() => openDay(date, noteId)}
      {...(!noteId && lock)}
      className={`flex w-full pointer-coarse:min-h-[44px] items-start gap-[10px] rounded-lg border bg-sidebar px-[12px] py-[10px] text-left hover:border-border-strong ${FOCUS_RING}`}
    >
      <Icon name="calendar" size={16} className="mt-[2px] text-subtle" />
      <span className="flex min-w-0 flex-1 flex-col gap-[2px]">
        <span className="font-semibold text-foreground">{noteId === null ? "데일리 노트 만들기" : "데일리 노트"}</span>
        {/* Two lines whatever it says, so the 태스크 below stay put as it arrives and from day to day. */}
        {noteId !== null && <span className="line-clamp-2 h-[2lh] break-words text-muted">{preview}</span>}
      </span>
      <Icon name="chevronRight" size={14} className="mt-[2px] text-subtle" />
    </button>
  );
}

/** The start of the 노트's text. Its checkboxes are stored as ids, so their titles are read from the 태스크 (ADR-0014). */
function useNotePreview(noteId: Id<"notes"> | null): string | undefined {
  const body = useQuery(api.notes.getBody, noteId ? { noteId } : "skip");
  const doc = body && parseDoc(body.doc);
  const taskIds = doc ? docTaskIds(doc).slice(0, PREVIEW_TASKS) : [];
  const found = useQuery(api.tasks.lookup, taskIds.length > 0 ? { taskIds } : "skip");
  if (doc === undefined || (taskIds.length > 0 && found === undefined)) {
    return undefined;
  }
  const tasks = new Map(
    found?.flatMap(({ taskId, task }) => (task ? [[taskId, { title: task.title, done: isClosed(task.status) }]] : [])),
  );
  return docText(fillTasks(doc, tasks)).replace(/\s+/gu, " ").slice(0, PREVIEW_CHARS);
}
