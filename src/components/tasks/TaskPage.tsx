/**
 * One 태스크 on its own page (issue #71, ADR-0018, DESIGN.md 「태스크 화면」):
 * its title and status, the properties that make it a project's issue
 * (기한, 반복, 프로젝트, 종류, 상위, 선행 작업, 링크), its 완료 조건, its 하위 태스크, its
 * detail, and its 타임라인 of comments and status changes.
 */

import { Link } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { type ReactElement, type ReactNode, type RefObject, useId, useRef, useState } from "react";
import { EditLock, useConnection, useEditLock, useOutboxLock } from "~/lib/connection.tsx";
import { isLocalId } from "~/lib/drafts/names.ts";
import { noop } from "~/lib/noop.ts";
import { usePlatform } from "~/lib/platform/index.tsx";
import { useQuery, useQueryResult } from "~/lib/query-cache.tsx";
import { isPressed, shortcutLabel } from "~/lib/shortcuts.ts";
import { api } from "../../../convex/_generated/api.js";
import type { Doc, Id } from "../../../convex/_generated/dataModel.js";
import { isTime } from "../../../convex/dueTime.ts";
import { isWebUrl } from "../../../convex/taskLinks.ts";
import type { RepeatRule } from "../../../convex/taskRepeat.ts";
import { isClosed, type Status } from "../../../convex/taskStatus.ts";
import { WEEKDAYS } from "../calendar/month.ts";
import { useNewIds } from "../drafts/new-ids.ts";
import { useTaskEdits } from "../drafts/use-task-edits.ts";
import { type UnsentText, useUnsentText } from "../drafts/use-unsent-text.ts";
import { Icon, type IconName } from "../layout/icons.tsx";
import { Loading, WHEN_CONNECTED } from "../layout/loading.tsx";
import { SaidAs } from "../layout/SaidAs.tsx";
import { BACK_LINK, FOCUS_RING, ICON_BUTTON_SM, ROW_MENU_TRIGGER } from "../layout/ui.ts";
import { nameProblem } from "../projects/names.ts";
import { ProjectIcon, WholeName } from "../projects/ProjectIcon.tsx";
import { openProjects, ProjectOptions } from "../projects/ProjectOptions.tsx";
import { useProjectOf } from "../projects/use-project-of.ts";
import { Command, CommandInput, CommandItem, CommandList } from "../ui/command.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu.tsx";
import { Popover, PopoverContent } from "../ui/popover.tsx";
import { Criteria } from "./Criteria.tsx";
import { KIND_LABEL, KIND_OPTIONS, taskNumber } from "./labels.ts";
import { GrowingText, PROPERTY_TEXT, ProgressBar, Property, Section } from "./page-parts.tsx";
import { repeatLabel, repeatOptions } from "./repeat-label.ts";
import { TaskPageShape, TimelineShape } from "./shapes.tsx";
import { CheckButton, checkedOf, StatusBox, StatusRadioItems } from "./status-menu.tsx";
import { TaskDetailEditor } from "./TaskDetailEditor.tsx";
import { type PickableTask, TaskPicker } from "./TaskPicker.tsx";
import { FIRST_DUE_DATE, LAST_DUE_DATE } from "./task-groups.ts";
import { type LinkKind, readLink } from "./task-links.ts";
import { absoluteTime, closedLabel, relativeTime, statusChangeText } from "./timeline.ts";
import { useTaskTrash } from "./trash.ts";
import { useBlockerEdits } from "./use-blocker-edits.ts";

type Page = NonNullable<FunctionReturnType<typeof api.tasks.get>>;
type Summary = Page["children"][number];
type Task = Doc<"tasks">;

const PROPERTY_BUTTON = `flex h-[28px] pointer-coarse:h-[44px] max-w-full min-w-0 items-center gap-[6px] rounded-md px-[8px] text-[13px] hover:bg-hover ${FOCUS_RING}`;

export function TaskPage({ taskId }: { taskId: string }): ReactElement {
  const { value: page, isFromDevice, isAwaited } = useQueryResult(api.tasks.get, { taskId });
  const { keyOf } = useNewIds();

  const back = (
    <Link to="/tasks" className={`${BACK_LINK} mb-[16px]`}>
      <Icon name="chevronLeft" size={14} />
      태스크
    </Link>
  );
  if (page === undefined) {
    return (
      <>
        {back}
        <Loading>
          <TaskPageShape />
        </Loading>
      </>
    );
  }
  if (page === null) {
    return (
      <>
        {back}
        <p className="text-[14px] text-muted">이 태스크를 찾을 수 없습니다.</p>
      </>
    );
  }
  const isUnmade = isLocalId(page.task._id) || isAwaited;
  return (
    <>
      {back}
      {/* 링크 are saved as one list, so even with the session confirmed no edit may start from an old one. */}
      <EditLock on={isFromDevice} isUnmade={isUnmade}>
        <TaskBody key={keyOf(page.task._id)} page={page} isUnmade={isUnmade} isAwaited={isAwaited} />
      </EditLock>
    </>
  );
}

/**
 * @param isUnmade  The server has yet to answer for it.
 * @param isAwaited  As `useQueryResult` says of `page`.
 */
function TaskBody({ page: given, isUnmade, isAwaited }: { page: Page; isUnmade: boolean; isAwaited: boolean }): ReactElement {
  const { task } = given;
  const tasks = useQuery(api.tasks.list, {});
  const projects = useQuery(api.projects.list, {});
  const projectOf = useProjectOf();
  // Its page as made here says nothing of the 프로젝트 it follows. The list, which has its 상위, does.
  const followed = isUnmade ? projectOf(tasks?.find(({ _id }) => _id === task._id)?.followedProjectId) : undefined;
  const page = followed ? { ...given, followedProject: followed } : given;
  const taskEdits = useTaskEdits();
  const { restore } = useTaskTrash();
  const taskLock = useOutboxLock();
  const project = page.project ?? page.followedProject;
  const [isDetailFilled, setIsDetailFilled] = useState(false);

  return (
    <article className="flex flex-col gap-[28px]">
      <header>
        {task.deletedAt !== undefined && (
          <div className="mb-[16px] flex items-center gap-[12px] rounded-lg border bg-sidebar px-[14px] py-[10px] text-[13px] text-muted">
            <span className="flex-1">휴지통에 있는 태스크입니다.</span>
            <button
              type="button"
              onClick={() => restore(task)}
              {...taskLock}
              className={`touch-target h-[28px] rounded-md border border-border-strong px-[10px] text-[13px] text-foreground hover:bg-hover ${FOCUS_RING}`}
            >
              복원
            </button>
          </div>
        )}
        <div className="flex items-start gap-[12px]">
          <CheckButton
            checked={checkedOf(task.status)}
            label={task.title}
            onPress={() => taskEdits.toggle(task)}
            lock={taskLock}
            className="mt-[11px] size-[18px] shrink-0 mobile:mt-[8px]"
          >
            <StatusBox status={task.status} />
          </CheckButton>
          <GrowingText
            label="태스크 제목"
            text={task.title}
            className="text-[32px] leading-[1.25] font-bold tracking-[-0.025em] text-foreground pointer-coarse:-my-[6px] pointer-coarse:py-[6px] mobile:text-[26px]"
            onSave={({ from, to }) => taskEdits.rename({ ...task, title: from }, to)}
          />
        </div>
        <p className="mt-[6px] flex flex-wrap items-center gap-x-[8px] pl-[30px] text-[13px] text-muted">
          {(task.number !== undefined || task.projectId !== undefined) && (
            <span className="tabular-nums">{taskNumber(task)}</span>
          )}
          {project ? (
            <Link
              to="/projects/$projectId"
              params={{ projectId: project._id }}
              className={`touch-target flex min-w-0 items-center gap-[4px] rounded-sm hover:text-foreground hover:underline ${FOCUS_RING}`}
            >
              <ProjectIcon color={projectOf(project._id)?.color} />
              <span className="min-w-0 break-words">{project.name}</span>
            </Link>
          ) : (
            <span>프로젝트 없음</span>
          )}
        </p>
      </header>

      <dl aria-label="속성" className="flex flex-col gap-[4px]">
        <StatusProperty page={page} tasks={tasks ?? []} />
        <DueDateProperty task={task} />
        <RepeatProperty task={task} />
        <ProjectProperty page={page} projects={projects ?? []} />
        <KindProperty task={task} />
        <ParentProperty page={page} tasks={tasks ?? []} />
        <BlockersProperty page={page} tasks={tasks ?? []} />
        <LinksProperty task={task} />
        <Property label="만든 이">
          <span className={PROPERTY_TEXT}>
            {task.createdBy ?? "나"}
            <time dateTime={new Date(task._creationTime).toISOString()} className="ml-[8px] text-[12px] text-subtle">
              {absoluteTime(task._creationTime)}
            </time>
          </span>
        </Property>
      </dl>

      <Criteria task={task} />

      <Children page={page} />

      <Section title="상세">
        <div className="rounded-lg border bg-sidebar px-[14px] py-[12px]">
          <TaskDetailEditor task={task} isAwaited={isAwaited} onFilled={() => setIsDetailFilled(true)} />
        </div>
      </Section>

      <Timeline taskId={task._id} isPlaced={isDetailFilled} isNew={isAwaited} />
    </article>
  );
}

const None = ({ children = "없음" }: { children?: ReactNode }) => <span className="text-subtle">{children}</span>;

function StatusProperty({ page, tasks }: { page: Page; tasks: readonly PickableTask[] }): ReactElement {
  const { task } = page;
  const lock = useEditLock();
  const taskLock = useOutboxLock();
  const taskEdits = useTaskEdits();
  const updateStatus = useMutation(api.tasks.updateStatus);
  const anchor = useRef<HTMLButtonElement>(null);
  const [picking, setPicking] = useState(false);
  const setStatus = (status: Status) => {
    if (status !== task.status) {
      return taskEdits.setStatus(task, status);
    }
    // From a 중복 to 안 하기로 함. Why a 태스크 was closed is no value an edit offline carries.
    if (task.closedReason === "duplicate" && !lock.disabled) {
      void updateStatus({ taskId: task._id, status }).catch(noop);
    }
  };

  return (
    <Property label="상태">
      <DropdownMenu>
        <DropdownMenuTrigger ref={anchor} aria-label="상태 바꾸기" {...taskLock} className={`-ml-[8px] ${PROPERTY_BUTTON}`}>
          <StatusBox status={task.status} size="sm" />
          {closedLabel(task.status, task.closedReason)}
          <Icon name="chevronDown" size={14} className="text-subtle" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <StatusRadioItems status={task.status} onChange={setStatus} />
          <DropdownMenuSeparator />
          {/* After the menu has closed and given focus back, so the picker keeps it. */}
          <DropdownMenuItem onClick={() => setTimeout(() => setPicking(true))} {...lock}>
            <Icon name="x" size={14} className="text-muted" />
            중복으로 닫기…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {task.closedReason === "duplicate" && page.duplicateOf && (
        <span className="flex min-w-0 items-center gap-[4px] text-[13px] text-muted">
          원본
          <TaskChip task={page.duplicateOf} />
        </span>
      )}
      {task.closedAt !== undefined && isClosed(task.status) && (
        <time
          dateTime={new Date(task.closedAt).toISOString()}
          title={absoluteTime(task.closedAt)}
          className="text-[12px] text-subtle"
        >
          {relativeTime(task.closedAt, Date.now())} 닫음
        </time>
      )}
      <TaskPicker
        open={picking}
        onOpenChange={setPicking}
        anchor={anchor}
        label="중복 원본 고르기"
        tasks={tasks.filter((t) => t._id !== task._id)}
        onPick={(duplicateOf) =>
          void updateStatus({ taskId: task._id, status: "canceled", closedReason: "duplicate", duplicateOf }).catch(noop)
        }
      />
    </Property>
  );
}

function DueDateProperty({ task }: { task: Task }): ReactElement {
  const lock = useOutboxLock();
  const taskEdits = useTaskEdits();
  /** What is being typed while it is no date yet, or one of the year 2. */
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <Property label="기한">
      <input
        type="date"
        aria-label="기한"
        min={FIRST_DUE_DATE}
        max={LAST_DUE_DATE}
        value={typed ?? task.dueDate ?? ""}
        onChange={(e) => {
          const { value } = e.currentTarget;
          const isDate = value >= FIRST_DUE_DATE;
          setTyped(isDate ? null : value);
          if (isDate) {
            taskEdits.setDueDate(task, value);
          }
        }}
        onBlur={() => setTyped(null)}
        {...lock}
        className={`-ml-[8px] ${PROPERTY_BUTTON} bg-transparent tabular-nums`}
      />
      {task.dueDate !== undefined && (
        <RemoveButton
          label="기한 빼기"
          lock={lock}
          onClick={() => {
            setTyped(null);
            taskEdits.setDueDate(task, null);
          }}
        />
      )}
      {task.dueDate !== undefined && <DueTime task={{ ...task, dueDate: task.dueDate }} />}
    </Property>
  );
}

/** The 시각 of a 기한 (ADR-0054), a small button until there is one. */
function DueTime({ task }: { task: Task & { dueDate: string } }): ReactElement {
  const lock = useOutboxLock();
  const taskEdits = useTaskEdits();
  /** What is being typed while it is no time yet, or null. */
  const [typed, setTyped] = useState<string | null>(null);
  if (task.dueTime === undefined && typed === null) {
    return (
      <button type="button" onClick={() => setTyped("")} {...lock} className={`${PROPERTY_BUTTON} text-muted`}>
        <Icon name="plus" size={14} className="text-subtle" />
        시각
      </button>
    );
  }
  return (
    <>
      <input
        type="time"
        aria-label="기한의 시각"
        // biome-ignore lint/a11y/noAutofocus: The 사용자 has just pressed to add one.
        autoFocus={typed !== null}
        value={typed ?? task.dueTime}
        onChange={(e) => {
          const { value } = e.currentTarget;
          setTyped(isTime(value) ? null : value);
          if (isTime(value)) {
            taskEdits.setDueTime(task, value);
          }
        }}
        onBlur={() => setTyped(null)}
        {...lock}
        className={`${PROPERTY_BUTTON} bg-transparent tabular-nums`}
      />
      {task.dueTime !== undefined && (
        <RemoveButton
          label="시각 빼기"
          lock={lock}
          onClick={() => {
            setTyped(null);
            taskEdits.setDueTime(task, null);
          }}
        />
      )}
    </>
  );
}

/** The 반복 (ADR-0042). A closed 태스크 has passed it on, so it is changed on the next one. */
function RepeatProperty({ task }: { task: Task }): ReactElement {
  const lock = useEditLock();
  const setRepeat = useMutation(api.tasks.setRepeat);
  /** What was chosen last, until the server has it: the next choice may come before. */
  const [chosen, setChosen] = useState<{ rule: RepeatRule | null } | null>(null);
  const rule = chosen ? chosen.rule : (task.repeat?.rule ?? null);
  const choose = (next: RepeatRule | null) => {
    const choice = { rule: next };
    setChosen(choice);
    const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
    void setRepeat({ taskId: task._id, repeat: next && { rule: next, timeZone } })
      .catch(noop)
      .finally(() => setChosen((now) => (now === choice ? null : now)));
  };
  const shown = rule ? repeatLabel(rule) : <None />;

  if (isClosed(task.status) || task.dueDate === undefined) {
    return (
      <Property label="반복">
        <span className="flex min-h-[28px] items-center text-[13px] pointer-coarse:min-h-[44px]">{shown}</span>
        {isClosed(task.status)
          ? task.next && (
              <Link to="/tasks/$taskId" params={{ taskId: task.next.taskId }} className={`${PROPERTY_BUTTON} text-muted`}>
                다음 태스크 열기
                <Icon name="arrowUpRight" size={14} className="text-subtle" />
              </Link>
            )
          : rule === null && <span className="text-[12px] text-subtle">기한을 정하면 반복할 수 있습니다</span>}
      </Property>
    );
  }
  const options = repeatOptions(task.dueDate, rule ?? undefined);
  return (
    <Property label="반복">
      <DropdownMenu>
        <DropdownMenuTrigger aria-label="반복 바꾸기" {...lock} className={`-ml-[8px] ${PROPERTY_BUTTON}`}>
          <Icon name="repeat" size={14} className="text-subtle" />
          {shown}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuRadioGroup
            value={rule && repeatLabel(rule)}
            onValueChange={(label: string) => choose(options.find((option) => repeatLabel(option) === label) ?? null)}
          >
            {options.map(repeatLabel).map((label) => (
              <DropdownMenuRadioItem key={label} value={label}>
                {label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          {rule ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => choose(null)}>반복 끝내기</DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {rule?.every === "week" && (
        <fieldset aria-label="반복하는 요일" className="flex min-w-auto gap-[2px]">
          {WEEKDAYS.map((name, day) => {
            const isOn = rule.on.includes(day);
            const on = isOn ? rule.on.filter((other) => other !== day) : [...rule.on, day].sort((a, b) => a - b);
            return (
              <button
                key={name}
                type="button"
                aria-label={`${name}요일`}
                aria-pressed={isOn}
                // The last one stays: a week without a day is no 반복.
                onClick={() => on.length > 0 && choose({ every: "week", on })}
                {...lock}
                className={`grid size-[28px] place-items-center rounded-md text-[13px] hover:bg-hover pointer-coarse:size-[44px] ${FOCUS_RING} ${
                  isOn ? "bg-accent-subtle font-semibold text-accent-fg" : "text-muted"
                }`}
              >
                {name}
              </button>
            );
          })}
        </fieldset>
      )}
      {rule ? <span className="text-[12px] text-subtle">닫으면 다음 기한의 태스크가 생깁니다</span> : null}
    </Property>
  );
}

function ProjectProperty({ page, projects }: { page: Page; projects: readonly Doc<"projects">[] }): ReactElement {
  const { task, project: current, followedProject } = page;
  const lock = useEditLock();
  const setProject = useMutation(api.tasks.setProject);
  const createProject = useMutation(api.projects.create);
  const anchor = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  /** Whether "새 프로젝트 만들기" was chosen: what is typed is then only a name, not a search. */
  const [naming, setNaming] = useState(false);
  const name = query.trim();
  const shown = naming ? [] : openProjects(projects, name);
  const problem = nameProblem(name, projects);
  const close = () => {
    setOpen(false);
    setQuery("");
    setNaming(false);
  };
  const choose = (projectId: Id<"projects"> | null) => {
    close();
    void setProject({ taskId: task._id, projectId }).catch(noop);
  };
  const shownName = current ?? followedProject;

  return (
    <Property label="프로젝트">
      <button
        ref={anchor}
        type="button"
        aria-label="프로젝트 바꾸기"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        {...lock}
        className={`-ml-[8px] ${PROPERTY_BUTTON}`}
      >
        <ProjectIcon color={projects.find((p) => p._id === shownName?._id)?.color} />
        {shownName ? <WholeName name={shownName.name} className={current ? "" : "text-muted"} /> : <None />}
      </button>
      <Popover open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
        <PopoverContent anchor={anchor} align="start" className="w-[300px] max-w-[calc(100vw-32px)]">
          <Command label={naming ? "새 프로젝트 만들기" : "프로젝트 고르기"} shouldFilter={false} loop={true}>
            <CommandInput
              ref={input}
              placeholder={naming ? "새 프로젝트 이름" : "프로젝트 찾기 또는 만들기"}
              value={query}
              onValueChange={setQuery}
            />
            <CommandList>
              <ProjectOptions projects={shown} chosen={task.projectId} onChoose={choose} />
              {current && name === "" && !naming && (
                <CommandItem value="clear" onSelect={() => choose(null)}>
                  <Icon name="x" size={14} className="text-subtle" />
                  프로젝트에서 빼기
                </CommandItem>
              )}
              {name === "" && !naming && (
                <CommandItem
                  value="name"
                  onSelect={() => {
                    setNaming(true);
                    input.current?.focus();
                  }}
                >
                  <Icon name="plus" size={14} className="text-subtle" />새 프로젝트 만들기…
                </CommandItem>
              )}
              {name === "" && naming && (
                <p className="px-[8px] py-[6px] text-[13px] text-subtle">
                  이름을 적고 Enter 를 누르면 만들어 이 태스크를 넣습니다.
                </p>
              )}
              {name !== "" && problem === null && (
                <CommandItem
                  value="create"
                  onSelect={() => {
                    close();
                    void createProject({ name })
                      .then((projectId) => setProject({ taskId: task._id, projectId }))
                      .catch(noop);
                  }}
                >
                  <Icon name="plus" size={14} className="text-subtle" />
                  <span className="min-w-0 flex-1 truncate">새 프로젝트 “{name}” 만들기</span>
                </CommandItem>
              )}
              {name !== "" && problem !== null && shown.every((p) => p.name !== name) && (
                <p role="alert" className="px-[8px] py-[6px] text-[13px] text-danger">
                  {problem}
                </p>
              )}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {current ? <span className="text-[12px] text-subtle">옮기면 그 프로젝트의 다음 번호를 받습니다</span> : null}
      {followedProject ? <span className="text-[12px] text-subtle">상위 태스크의 프로젝트를 따릅니다</span> : null}
    </Property>
  );
}

function KindProperty({ task }: { task: Task }): ReactElement {
  const lock = useEditLock();
  const update = useMutation(api.tasks.update);
  const setKind = (kind: Task["kind"] | null) => void update({ taskId: task._id, kind: kind ?? null }).catch(noop);
  return (
    <Property label="종류">
      <DropdownMenu>
        <DropdownMenuTrigger aria-label="종류 바꾸기" {...lock} className={`-ml-[8px] ${PROPERTY_BUTTON}`}>
          <Icon name="tag" size={14} className="text-subtle" />
          {task.kind ? KIND_LABEL[task.kind] : <None />}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuRadioGroup value={task.kind ?? null} onValueChange={(kind: Task["kind"]) => setKind(kind)}>
            {KIND_OPTIONS.map(({ key, label }) => (
              <DropdownMenuRadioItem key={key} value={key}>
                {label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          {task.kind ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => setKind(null)}>종류 없음</DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </Property>
  );
}

/** A 태스크 that could become this one's 상위: not itself, nor anything below it. */
function belowOrSelf(taskId: Id<"tasks">, tasks: readonly { _id: Id<"tasks">; parentId?: Id<"tasks"> }[]): Set<Id<"tasks">> {
  const found = new Set<Id<"tasks">>([taskId]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const t of tasks) {
      if (t.parentId !== undefined && found.has(t.parentId) && !found.has(t._id)) {
        found.add(t._id);
        grew = true;
      }
    }
  }
  return found;
}

function ParentProperty({ page, tasks }: { page: Page; tasks: readonly Task[] }): ReactElement {
  const { task } = page;
  const update = useMutation(api.tasks.update);
  const anchor = useRef<HTMLButtonElement>(null);
  const [picking, setPicking] = useState(false);
  const setParent = (parentId: Id<"tasks"> | null) => void update({ taskId: task._id, parentId }).catch(noop);
  const excluded = belowOrSelf(task._id, tasks);

  return (
    <Property label="상위">
      {page.parent ? <TaskChip task={page.parent} /> : <None />}
      <PickButton anchor={anchor} label={page.parent ? "상위 바꾸기" : "상위 고르기"} onClick={() => setPicking(true)} />
      {page.parent ? <RemoveButton label="상위 풀기" onClick={() => setParent(null)} /> : null}
      <TaskPicker
        open={picking}
        onOpenChange={setPicking}
        anchor={anchor}
        label="상위 고르기"
        tasks={tasks.filter((t) => !excluded.has(t._id))}
        onPick={setParent}
      />
    </Property>
  );
}

function BlockersProperty({ page, tasks }: { page: Page; tasks: readonly PickableTask[] }): ReactElement {
  const { task } = page;
  const { addBlocker, removeBlocker } = useBlockerEdits();
  const anchor = useRef<HTMLButtonElement>(null);
  const [picking, setPicking] = useState(false);
  const taken = new Set([task._id, ...(task.blockedBy ?? [])]);

  return (
    <Property label="선행 작업">
      {page.blockers.length === 0 ? (
        <None />
      ) : (
        <ul aria-label="선행 작업" className="flex w-full flex-col">
          {page.blockers.map((blocker) => (
            <li key={blocker._id} className="group flex min-w-0 items-center gap-[4px]">
              <TaskChip task={blocker} />
              <RemoveButton
                label={`선행 작업 빼기: ${blocker.title}`}
                onClick={() => void removeBlocker({ taskId: task._id, blockerId: blocker._id }).catch(noop)}
              />
            </li>
          ))}
        </ul>
      )}
      <PickButton anchor={anchor} label="선행 작업 추가" onClick={() => setPicking(true)} />
      <TaskPicker
        open={picking}
        onOpenChange={setPicking}
        anchor={anchor}
        label="선행 작업 추가"
        tasks={tasks.filter((t) => !taken.has(t._id))}
        onPick={(blockerId) => void addBlocker({ taskId: task._id, blockerId }).catch(noop)}
      />
    </Property>
  );
}

function LinksProperty({ task }: { task: Task }): ReactElement {
  const lock = useEditLock();
  const update = useMutation(api.tasks.update);
  const platform = usePlatform();
  const url = useUnsentText("linkUrl", task._id);
  const title = useUnsentText("linkTitle", task._id);
  // `left` half written: open again, but not taking the focus.
  const [form, setForm] = useState<"closed" | "asked" | "left">(url.text !== "" || title.text !== "" ? "left" : "closed");
  const adding = form !== "closed";
  const cancel = () => {
    setForm("closed");
    url.write("");
    title.write("");
  };
  const links = task.links ?? [];
  /** Whether it was saved. */
  const save = (next: { url: string; title?: string }[]) =>
    update({ taskId: task._id, links: next }).then(
      () => true,
      () => false,
    );
  const add = async (link: { url: string; title?: string }) => {
    setForm("closed");
    if (await save([...links, link])) {
      url.sent(url.text);
      title.sent(title.text);
    } else {
      setForm("left");
    }
  };

  return (
    <Property label="링크">
      {links.length === 0 && !adding && <None />}
      {links.length > 0 && (
        <ul aria-label="링크" className="flex w-full flex-col">
          {links.map((link, i) => {
            const read = readLink(link.url);
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: The same address may be there twice.
              <li key={`${i}-${link.url}`} className="group flex min-w-0 items-center gap-[4px]">
                <a
                  href={link.url}
                  title={link.url}
                  onClick={(e) => {
                    e.preventDefault();
                    void platform.openExternal(link.url).catch(noop);
                  }}
                  className={`flex h-[28px] pointer-coarse:h-[44px] min-w-0 items-center gap-[6px] rounded-md px-[6px] text-[13px] hover:bg-hover ${FOCUS_RING}`}
                >
                  <Icon name={LINK_ICON[read.kind]} size={14} className="text-subtle" />
                  <span className="shrink-0 font-semibold">{read.label}</span>
                  {link.title ? <span className="min-w-0 truncate text-muted">{link.title}</span> : null}
                </a>
                <RemoveButton label={`링크 빼기: ${read.label}`} onClick={() => void save(links.filter((_, j) => j !== i))} />
              </li>
            );
          })}
        </ul>
      )}
      {adding ? (
        <LinkForm url={url} title={title} takesFocus={form === "asked"} onCancel={cancel} onAdd={(link) => void add(link)} />
      ) : (
        <button type="button" onClick={() => setForm("asked")} {...lock} className={`${PROPERTY_BUTTON} text-muted`}>
          <Icon name="plus" size={14} className="text-subtle" />
          링크 추가
        </button>
      )}
    </Property>
  );
}

const LINK_ICON: Record<LinkKind, IconName> = {
  pr: "gitPullRequest",
  issue: "link",
  branch: "gitBranch",
  commit: "gitCommit",
  page: "link",
};

const INPUT =
  "h-[30px] pointer-coarse:h-[44px] min-w-0 rounded-md border border-border-strong bg-canvas px-[8px] text-[13px] outline-hidden focus:border-accent";

function LinkForm({
  url: { text: url, write: setUrl },
  title: { text: title, write: setTitle },
  takesFocus,
  onAdd,
  onCancel,
}: {
  url: UnsentText;
  title: UnsentText;
  takesFocus: boolean;
  onAdd: (link: { url: string; title?: string }) => void;
  onCancel: () => void;
}): ReactElement {
  const lock = useEditLock();
  const [refused, setRefused] = useState(false);
  const errorId = useId();
  return (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: Esc in any of its fields closes it, and each comes up to here.
    <form
      aria-label="링크 추가"
      onSubmit={(e) => {
        e.preventDefault();
        if (url.trim() === "") {
          return;
        }
        if (!isWebUrl(url.trim())) {
          setRefused(true);
          return;
        }
        onAdd(title.trim() ? { url: url.trim(), title: title.trim() } : { url: url.trim() });
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          onCancel();
        }
      }}
      className="flex w-full flex-wrap items-center gap-[6px]"
    >
      <input
        aria-label="주소"
        placeholder="https://github.com/…/pull/75"
        // biome-ignore lint/a11y/noAutofocus: The 사용자 has just pressed to add one.
        autoFocus={takesFocus}
        value={url}
        aria-invalid={refused}
        aria-describedby={refused ? errorId : undefined}
        onChange={(e) => {
          setUrl(e.target.value);
          setRefused(false);
        }}
        {...lock}
        className={`${INPUT} flex-[2_1_220px]`}
      />
      <input
        aria-label="제목 (선택)"
        placeholder="제목 (선택)"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        {...lock}
        className={`${INPUT} flex-[1_1_140px]`}
      />
      <button
        type="submit"
        disabled={url.trim() === ""}
        {...lock}
        className={`h-[30px] pointer-coarse:h-[44px] rounded-md border border-border-strong px-[10px] text-[13px] hover:bg-hover not-data-locked:disabled:opacity-50 ${FOCUS_RING}`}
      >
        추가
      </button>
      <button
        type="button"
        onClick={onCancel}
        className={`h-[30px] pointer-coarse:h-[44px] pointer-coarse:min-w-[44px] rounded-md px-[8px] text-[13px] text-muted hover:bg-hover ${FOCUS_RING}`}
      >
        취소
      </button>
      {refused ? (
        <p id={errorId} role="alert" className="w-full text-[12px] text-danger">
          http:// 나 https:// 로 시작하는 주소만 넣을 수 있습니다. 브랜치는 GitHub 의 브랜치 주소로 넣어 주세요.
        </p>
      ) : null}
    </form>
  );
}

function PickButton({
  anchor,
  label,
  onClick,
}: {
  anchor: RefObject<HTMLButtonElement | null>;
  label: string;
  onClick: () => void;
}): ReactElement {
  const lock = useEditLock();
  return (
    <button
      ref={anchor}
      type="button"
      aria-haspopup="dialog"
      onClick={onClick}
      {...lock}
      className={`${PROPERTY_BUTTON} text-muted`}
    >
      <Icon name="plus" size={14} className="text-subtle" />
      {label}
    </button>
  );
}

function RemoveButton({
  label,
  onClick,
  lock: ownLock,
}: {
  label: string;
  onClick: () => void;
  /** `useEditLock` unless told otherwise. */
  lock?: ReturnType<typeof useEditLock>;
}): ReactElement {
  const editLock = useEditLock();
  const lock = ownLock ?? editLock;
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      {...lock}
      className={`${ICON_BUTTON_SM} pointer-coarse:mx-[7px]`}
    >
      <Icon name="x" size={14} />
    </button>
  );
}

/** Another 태스크, linked to its page: its box, 번호 and title. */
function TaskChip({ task }: { task: Summary }): ReactElement {
  return (
    <Link
      to="/tasks/$taskId"
      params={{ taskId: task._id }}
      className={`flex h-[28px] pointer-coarse:h-[44px] min-w-0 items-center gap-[6px] rounded-md px-[6px] text-[13px] hover:bg-hover ${FOCUS_RING}`}
    >
      <StatusBox status={task.status} size="sm" />
      {task.number !== undefined && <span className="shrink-0 tabular-nums text-subtle">#{task.number}</span>}
      <span className={`min-w-0 truncate ${isClosed(task.status) || task.deleted ? "text-subtle" : ""}`}>{task.title}</span>
      {task.deleted ? <span className="shrink-0 text-[12px] text-subtle">휴지통</span> : null}
    </Link>
  );
}

function Children({ page }: { page: Page }): ReactElement {
  const { keyOf } = useNewIds();
  const lock = useOutboxLock();
  const taskEdits = useTaskEdits();
  const { children } = page;
  const closedCount = children.filter((c) => isClosed(c.status)).length;
  return (
    <Section
      title="하위 태스크"
      count={
        children.length > 0 ? (
          <SaidAs label={`${children.length}개 중 ${closedCount}개 닫힘`}>
            {closedCount}/{children.length}
          </SaidAs>
        ) : undefined
      }
    >
      {children.length === 0 ? (
        <p className="text-[13px] text-subtle">상세에 [ ] 로 태스크를 적으면 하위 태스크가 됩니다.</p>
      ) : (
        <>
          <ProgressBar
            label={`하위 태스크 ${children.length}개 중 ${closedCount}개 닫힘`}
            done={closedCount}
            total={children.length}
          />
          <ul aria-label="하위 태스크" className="overflow-hidden rounded-xl border">
            {children.map((child) => {
              const done = isClosed(child.status);
              return (
                <li
                  key={keyOf(child._id)}
                  className="flex h-[40px] items-center gap-[10px] border-t px-[10px] pointer-coarse:h-[44px] pointer-coarse:px-[13px] first:border-t-0"
                >
                  <CheckButton
                    checked={checkedOf(child.status)}
                    label={child.title}
                    onPress={() => taskEdits.toggle(child)}
                    lock={lock}
                    className="size-[18px] shrink-0"
                  >
                    <StatusBox status={child.status} />
                  </CheckButton>
                  <Link
                    to="/tasks/$taskId"
                    params={{ taskId: child._id }}
                    className={`min-w-0 truncate rounded-sm text-[14px] pointer-coarse:leading-[44px] hover:underline ${FOCUS_RING} ${
                      done ? "text-subtle line-through" : "text-foreground"
                    }`}
                  >
                    {child.number !== undefined && (
                      <span className="mr-[6px] text-[13px] tabular-nums text-subtle">#{child.number}</span>
                    )}
                    {child.title}
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Section>
  );
}

/**
 * @param isPlaced  What stands above has its height, so this will not be pushed down.
 * @param isNew  It opens on a 태스크 just made here, with nothing on it yet as far as this device knows.
 */
function Timeline({ taskId, isPlaced, isNew }: { taskId: Id<"tasks">; isPlaced: boolean; isNew: boolean }): ReactElement {
  const { value, isFromDevice } = useQueryResult(api.taskEvents.list, { taskId });
  // Not kept as the answer: before a 태스크 goes, its 댓글 are asked for, and would be none (`useConvert`).
  const [atFirst] = useState(isNew ? [] : undefined);
  const events = value ?? atFirst;
  const { isOffline } = useConnection();
  const lock = useEditLock(isFromDevice);
  const addComment = useMutation(api.taskEvents.addComment);
  const removeComment = useMutation(api.taskEvents.removeComment);
  const { text: body, write: setBody, send, isSending } = useUnsentText("comment", taskId);
  const now = Date.now();
  const submit = () => send((text) => addComment({ taskId, body: text }));

  // Whole, the form under the events too: they would push it down as they come.
  if (!isOffline && (!isPlaced || events === undefined)) {
    return <Loading>{isPlaced ? <TimelineShape /> : null}</Loading>;
  }
  return (
    <Section title="타임라인">
      {events === undefined && <p className="mb-[12px] text-[13px] text-subtle">{WHEN_CONNECTED}</p>}
      {events?.length === 0 && <p className="mb-[12px] text-[13px] text-subtle">아직 댓글도 상태 변경도 없습니다.</p>}
      {events !== undefined && events.length > 0 && (
        <ol aria-label="타임라인" className="mb-[16px] flex flex-col gap-[12px]">
          {events.map((event) => {
            const when = (
              <time
                dateTime={new Date(event._creationTime).toISOString()}
                title={absoluteTime(event._creationTime)}
                className="text-[12px] text-subtle"
              >
                {relativeTime(event._creationTime, now)}
              </time>
            );
            const author = event.author ?? "나";
            return event.kind === "status" ? (
              <li key={event._id} className="flex flex-wrap items-center gap-x-[8px] text-[13px] text-muted">
                <StatusBox status={event.to} size="sm" />
                <span className="font-semibold text-foreground">{author}</span>
                <span>{statusChangeText(event.from, event.to, event.closedReason)}</span>
                {when}
              </li>
            ) : (
              <li key={event._id} className="group rounded-lg border px-[14px] py-[10px]">
                <div className="mb-[4px] flex items-center gap-[8px] text-[13px]">
                  <span className="font-semibold">{author}</span>
                  {when}
                  {event.author === undefined && (
                    <button
                      type="button"
                      aria-label="댓글 지우기"
                      title="댓글 지우기"
                      onClick={() => void removeComment({ eventId: event._id }).catch(noop)}
                      {...lock}
                      className={`ml-auto ${ROW_MENU_TRIGGER}`}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  )}
                </div>
                <p className="text-[14px] whitespace-pre-wrap text-foreground">{event.body}</p>
              </li>
            );
          })}
        </ol>
      )}
      <form
        aria-label="댓글 달기"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        title={lock.title}
        data-locked={lock["data-locked"]}
        className="rounded-lg border focus-within:border-accent"
      >
        <textarea
          aria-label="댓글"
          placeholder="댓글 남기기"
          rows={3}
          disabled={lock.disabled}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            if (isPressed(e, "comment") && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          className="block w-full resize-y bg-transparent px-[12px] py-[10px] text-[14px] outline-hidden placeholder:text-subtle"
        />
        <div className="flex items-center justify-end gap-[8px] px-[8px] pb-[8px]">
          <kbd className="font-sans text-[11px] text-subtle">{shortcutLabel("comment")}</kbd>
          <button
            type="submit"
            disabled={body.trim() === "" || isSending || lock.disabled}
            className={`h-[28px] pointer-coarse:h-[44px] rounded-md border border-border-strong px-[10px] text-[13px] font-semibold hover:bg-hover not-data-locked:disabled:opacity-50 ${FOCUS_RING}`}
          >
            댓글 달기
          </button>
        </div>
      </form>
    </Section>
  );
}
