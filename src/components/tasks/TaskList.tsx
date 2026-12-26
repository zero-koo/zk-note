/**
 * Every 태스크 of the 소유자, in due groups (issue #46, DESIGN.md
 * 「태스크 목록 줄」). Changing a 태스크 here changes the 태스크; a 노트
 * showing its checkbox follows (ADR-0012). A 태스크 opens here to edit its
 * detail (issue #12). Which rows are open is this screen's own: a 노트's
 * folding is the 태스크's, but here every row starts closed (ADR-0013).
 */

import { Link } from "@tanstack/react-router";
import { type ReactElement, useState } from "react";
import { EditLock, useConnection } from "~/lib/connection.tsx";
import type { NewDue } from "~/lib/due-in-title.ts";
import { localDate } from "~/lib/local-date.ts";
import { useQuery, useQueryResult } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Doc, Id } from "../../../convex/_generated/dataModel.js";
import { LIST_LIMIT, OPEN_TASK_LIMIT } from "../../../convex/limits.ts";
import { useNewIds } from "../drafts/new-ids.ts";
import { useTaskEdits } from "../drafts/use-task-edits.ts";
import { Icon } from "../layout/icons.tsx";
import { Bar, Loading } from "../layout/loading.tsx";
import { FOCUS_RING } from "../layout/ui.ts";
import { ProjectIcon } from "../projects/ProjectIcon.tsx";
import { useProjectOf } from "../projects/use-project-of.ts";
import { ListFoot } from "./ListFoot.tsx";
import { KIND_OPTIONS, STATUS_LABEL } from "./labels.ts";
import {
  BlockerChip,
  CONTROLS,
  Count,
  FilterChip,
  FoldedGroup,
  Group,
  NEW_TASK_PLACE,
  RowGroup,
  Segments,
} from "./list-controls.tsx";
import { MoveOverdue } from "./MoveOverdue.tsx";
import { NewTaskInput } from "./NewTaskInput.tsx";
import { TaskListShape } from "./shapes.tsx";
import { TaskRow, useOpenRows, useTaskSources } from "./TaskRow.tsx";
import {
  countTasks,
  cutShort,
  DUE_GROUPS,
  type Filters,
  groupTasks,
  type Nested,
  newTask,
  relationsOf,
  type Segment,
} from "./task-groups.ts";
import { usePicks } from "./use-picks.ts";
import { useTogether } from "./use-together.ts";

type Task = Doc<"tasks"> & { followedProjectId?: Id<"projects"> };

/** @param startsWith  The 기한 filter it opens with. */
export function TaskList({ startsWith }: { startsWith?: Filters["due"] }): ReactElement {
  const { value: tasks, isFromDevice } = useQueryResult(api.tasks.list, {});
  const trashed = useQuery(api.tasks.trashed, {});
  const projects = useQuery(api.projects.list, {});
  const taskEdits = useTaskEdits();
  const { keyOf } = useNewIds();
  const projectOf = useProjectOf();
  const { isOffline } = useConnection();
  const { source, noteOptions } = useTaskSources(tasks ?? []);
  const [segment, setSegment] = useState<Segment>("all");
  const [filters, setFilters] = useState<Filters>({ due: startsWith });
  const openRows = useOpenRows();
  const [closedOpen, setClosedOpen] = useState(false);
  const together = useTogether(tasks ?? []);

  const today = localDate(new Date());
  // A 태스크 whose 노트 is in the 휴지통 says 「노트 없음」, and is found by it.
  const listed =
    filters.note === "none"
      ? (tasks ?? []).map((t) => (source(t) === null ? { ...t, linkedNoteId: undefined } : t))
      : (tasks ?? []);
  const { open: groups, closed } = groupTasks(listed, segment, filters, today);
  const closedShown = segment === "all" && !closedOpen ? [] : (closed ?? []);
  const picks = usePicks([...groups.flatMap(({ rows }) => rows), ...closedShown].map(({ task }) => task));

  const { total, remaining } = countTasks(tasks ?? []);
  const cut = cutShort(tasks ?? []);
  const openLimit = OPEN_TASK_LIMIT.toLocaleString("ko-KR");
  // A row names its 프로젝트 before its other marks, which it would push aside.
  const isWaiting = tasks === undefined || (projects === undefined && !isOffline);
  const header = (
    <header className="mb-[24px]">
      <div className="flex items-center justify-between gap-[12px]">
        <h1 className="text-[32px] leading-[1.25] font-bold tracking-[-0.025em] mobile:text-[26px]">태스크</h1>
        <Link
          to="/tasks/trash"
          className={`touch-target flex h-[28px] shrink-0 items-center gap-[6px] rounded-md px-[8px] text-[13px] text-muted hover:bg-hover hover:text-foreground ${FOCUS_RING}`}
        >
          <Icon name="trash" size={14} className="text-subtle" />
          휴지통
          {trashed !== undefined && trashed.length > 0 && <Count n={trashed.length} />}
        </Link>
      </div>
      {/* While waiting, the placeholder below keeps the place of this line. */}
      {!isWaiting && (
        <p className="mt-[6px] text-[13px] text-muted">
          {remaining}개 남음 · {cut.open ? `열린 태스크는 ${openLimit}개까지만 보입니다` : "노트의 태스크가 모두 여기 모인다"}
        </p>
      )}
    </header>
  );

  if (isWaiting) {
    return (
      <>
        {header}
        <Loading>
          <div className="-mt-[18px] mb-[24px] flex h-[20.8px] items-center">
            <Bar className="w-[260px]" />
          </div>
          <TaskListShape chips={5} />
        </Loading>
      </>
    );
  }

  const create = (title: string, due?: NewDue) => {
    const made = newTask(segment, filters, today, due);
    const { projectId, ...values } = made.task;
    const project = projects?.find(({ _id }) => _id === projectId);
    taskEdits.make({ title, ...values, project: project && { id: project._id, name: project.name } });
    setFilters(made.filters);
  };
  const relations = relationsOf(tasks);
  /** What 「지난 기한」 shows, but for a 하위 태스크 that is there only to sit under its 상위. */
  const overdue = groups
    .filter(({ key }) => key === "overdue")
    .flatMap(({ rows }) => rows.map(({ task }) => task))
    .filter(({ dueDate }) => dueDate !== undefined);
  const row = ({ task, depth }: Nested<{ task: Task }>) => (
    <TaskRow
      key={keyOf(task._id)}
      task={task}
      source={source(task)}
      project={projectOf(task.projectId ?? task.followedProjectId)}
      depth={depth}
      today={today}
      blocked={relations.blocked.has(task._id)}
      progress={relations.progress.get(task._id)}
      picks={picks}
      isOpen={openRows.isOpen(keyOf(task._id))}
      onToggleOpen={() => openRows.toggle(keyOf(task._id))}
    />
  );
  // A 보관 프로젝트 is not on offer, but one already chosen stays so the choice stays visible.
  const projectOptions = (projects ?? [])
    .filter((p) => p.archivedAt === undefined || p._id === filters.project)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((p) => ({ value: p._id, label: p.name, icon: <ProjectIcon color={p.color} /> }));

  return (
    <EditLock on={isFromDevice}>
      {header}
      <div className={CONTROLS}>
        <Segments tasks={tasks} total={total} chosen={segment} onChoose={setSegment} />
        <div className="flex flex-wrap gap-[8px]">
          <FilterChip
            icon="calendar"
            name="기한"
            value={filters.due}
            options={[
              { value: "byToday" as const, label: "오늘까지" },
              ...DUE_GROUPS.map(({ key, label }) => ({ value: key, label })),
            ]}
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
            icon="layers"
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
          <BlockerChip value={filters.blockers} onChange={(blockers) => setFilters((f) => ({ ...f, blockers }))} />
        </div>
      </div>
      <NewTaskInput
        field="task"
        readsDue={true}
        onCreate={create}
        className={`gap-[12px] pr-[10px] pl-[42px] text-[14px] mobile:pr-[12px] mobile:pl-[44px] ${NEW_TASK_PLACE}`}
      />

      {tasks.length === 0 ? (
        <p className="text-[14px] text-muted">아직 태스크가 없습니다. 여기 적거나 노트에 태스크를 쓰면 모입니다.</p>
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
              <Count n={group.rows.length} />
            </>
          }
          actions={
            group.key === "overdue" && (
              <MoveOverdue
                count={overdue.length}
                isSaving={together.isSaving}
                onMove={(to) => together.setDueDate(overdue, to)}
              />
            )
          }
        >
          <ul aria-label={group.label} className="overflow-hidden rounded-xl border">
            {group.rows.map(row)}
          </ul>
        </Group>
      ))}

      {cut.open && groups.length > 0 && (
        <p className="mb-[28px] text-[12px] text-subtle">
          열린 태스크가 {openLimit}개를 넘으면 나머지는 보이지 않습니다. 남은 개수와 막힘, 시작 가능도 보이는 것만으로
          정합니다.
        </p>
      )}

      {closed !== null &&
        closed.length > 0 &&
        (segment === "all" ? (
          <FoldedGroup label="닫힘" count={closed.length} open={closedOpen} onToggle={() => setClosedOpen((v) => !v)}>
            {closed.map(row)}
          </FoldedGroup>
        ) : (
          <RowGroup label={STATUS_LABEL[segment]} count={closed.length}>
            {closed.map(row)}
          </RowGroup>
        ))}
      {closed !== null && cut.closed && (
        <p className="mt-[8px] text-[12px] text-subtle">
          완료와 안 하기로 함은 저마다 최근에 닫은 {LIST_LIMIT}개까지만 보이고, 하위 진행도 보이는 것만 셉니다. 더 오래된 것은
          검색에서 제목으로 찾습니다.
        </p>
      )}
      <ListFoot picks={picks} together={together} tasks={tasks} />
    </EditLock>
  );
}
