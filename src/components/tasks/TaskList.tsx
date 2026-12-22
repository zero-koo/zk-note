/**
 * Every 태스크 of the 소유자, in due groups (issue #46, DESIGN.md
 * 「태스크 목록 줄」). Changing a 태스크 here changes the 태스크; a 노트
 * showing its checkbox follows (ADR-0012). A 태스크 opens here to edit its
 * detail (issue #12). Which rows are open is this screen's own: a 노트's
 * folding is the 태스크's, but here every row starts closed (ADR-0013).
 */
import { useState, type ReactElement } from "react";
import { useMutation, useQuery } from "convex/react";
import { Link } from "@tanstack/react-router";
import { api } from "../../../convex/_generated/api";
import type { Doc } from "../../../convex/_generated/dataModel";
import { localDate } from "~/lib/local-date";
import { Icon } from "../layout/icons";
import { FOCUS_RING } from "../layout/ui";
import { Count, FilterChip, Group, Segments } from "./list-controls";
import { NewTaskInput } from "./NewTaskInput";
import { TaskRow, useOpenRows, useTaskSources } from "./TaskRow";
import {
  DUE_GROUPS,
  groupTasks,
  newTask,
  relationsOf,
  type Filters,
  type Segment,
} from "./task-groups";
import { KIND_OPTIONS, STATUS_LABEL } from "./labels";
import { isClosed } from "../../../convex/taskStatus";

type Task = Doc<"tasks">;

export function TaskList(): ReactElement {
  const tasks = useQuery(api.tasks.list, {});
  const trashed = useQuery(api.tasks.trashed, {});
  const projects = useQuery(api.projects.list, {});
  const createTask = useMutation(api.tasks.create);
  const { source, noteOptions } = useTaskSources(tasks ?? []);
  const [segment, setSegment] = useState<Segment>("all");
  const [filters, setFilters] = useState<Filters>({});
  const openRows = useOpenRows();
  const [closedOpen, setClosedOpen] = useState(false);

  const remaining = (tasks ?? []).filter((t) => !isClosed(t.status)).length;
  const header = (
    <header className="mb-[24px]">
      <div className="flex items-center justify-between gap-[12px]">
        <h1 className="text-[32px] leading-[1.25] font-bold tracking-[-0.025em] mobile:text-[26px]">태스크</h1>
        <Link
          to="/tasks/trash"
          className={`flex h-[28px] shrink-0 items-center gap-[6px] rounded-md px-[8px] text-[13px] text-muted hover:bg-hover hover:text-foreground ${FOCUS_RING}`}
        >
          <Icon name="trash" size={14} className="text-subtle" />
          휴지통
          {trashed !== undefined && trashed.length > 0 && <Count n={trashed.length} />}
        </Link>
      </div>
      {tasks !== undefined && (
        <p className="mt-[6px] text-[13px] text-muted">{remaining}개 남음 · 노트의 체크박스가 모두 여기 모인다</p>
      )}
    </header>
  );

  if (tasks === undefined) {
    return (
      <>
        {header}
        <p className="text-muted">불러오는 중…</p>
      </>
    );
  }

  const today = localDate(new Date());
  const create = (title: string) => {
    const made = newTask(segment, filters, today);
    void createTask({ title, ...made.task }).catch(() => {});
    setFilters(made.filters);
  };
  const { open: groups, closed } = groupTasks(tasks, segment, filters, today);
  const relations = relationsOf(tasks);
  const closedLabel = segment === "all" ? "닫힘" : STATUS_LABEL[segment];
  const showClosed = segment !== "all" || closedOpen;
  const row = (task: Task) => (
    <TaskRow
      key={task._id}
      task={task}
      source={source(task)}
      today={today}
      blocked={relations.blocked.has(task._id)}
      progress={relations.progress.get(task._id)}
      isOpen={openRows.isOpen(task._id)}
      onToggleOpen={() => openRows.toggle(task._id)}
    />
  );
  const projectOptions = [...(projects ?? [])]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((p) => ({ value: p._id, label: p.name }));

  return (
    <>
      {header}
      {tasks.length > 0 && (
        <div className="mb-[16px] flex flex-wrap items-center justify-between gap-[8px] mobile:flex-col mobile:items-stretch">
          <Segments tasks={tasks} chosen={segment} onChoose={setSegment} />
          <div className="flex flex-wrap gap-[8px]">
            <FilterChip
              icon="calendar"
              name="기한"
              value={filters.due}
              options={DUE_GROUPS.map(({ key, label }) => ({ value: key, label }))}
              onChange={(due) => setFilters((f) => ({ ...f, due }))}
            />
            <FilterChip
              icon="file"
              name="노트"
              value={filters.note}
              options={[...noteOptions, { value: "none" as const, label: "노트 없음" }]}
              onChange={(note) => setFilters((f) => ({ ...f, note }))}
            />
            <FilterChip
              icon="hash"
              name="프로젝트"
              value={filters.project}
              options={[...projectOptions, { value: "none" as const, label: "프로젝트 없음" }]}
              onChange={(project) => setFilters((f) => ({ ...f, project }))}
            />
            <FilterChip
              icon="tag"
              name="종류"
              value={filters.kind}
              options={[
                ...KIND_OPTIONS.map(({ key, label }) => ({ value: key, label })),
                { value: "none" as const, label: "종류 없음" },
              ]}
              onChange={(kind) => setFilters((f) => ({ ...f, kind }))}
            />
          </div>
        </div>
      )}
      <NewTaskInput
        onCreate={create}
        className="mb-[28px] h-[40px] gap-[12px] pr-[10px] pl-[42px] text-[14px] mobile:pr-[12px] mobile:pl-[44px]"
      />

      {tasks.length === 0 ? (
        <p className="text-[14px] text-muted">아직 태스크가 없습니다. 여기 적거나 노트에 체크박스를 쓰면 모입니다.</p>
      ) : (
        groups.length === 0 &&
        (closed === null || closed.length === 0) && <p className="text-[14px] text-muted">조건에 맞는 태스크가 없습니다.</p>
      )}

      {groups.map((group) => (
        <Group
          key={group.key}
          title={
            <>
              <span className={group.key === "overdue" ? "text-warning" : ""}>{group.label}</span>
              <Count n={group.tasks.length} />
            </>
          }
        >
          <ul aria-label={group.label} className="overflow-hidden rounded-xl border">
            {group.tasks.map(row)}
          </ul>
        </Group>
      ))}

      {closed !== null && closed.length > 0 && (
        <Group
          title={
            segment === "all" ? (
              <button
                type="button"
                aria-expanded={showClosed}
                onClick={() => setClosedOpen((v) => !v)}
                className={`-ml-[4px] flex items-center gap-[4px] rounded-sm px-[4px] hover:text-foreground ${FOCUS_RING}`}
              >
                <Icon name={showClosed ? "chevronDown" : "chevronRight"} size={14} />
                {closedLabel}
                <Count n={closed.length} />
              </button>
            ) : (
              <>
                {closedLabel}
                <Count n={closed.length} />
              </>
            )
          }
          muted
        >
          {showClosed && (
            <ul aria-label={closedLabel} className="overflow-hidden rounded-xl border">
              {closed.map(row)}
            </ul>
          )}
        </Group>
      )}
    </>
  );
}
