/**
 * One 프로젝트 (DESIGN.md 「프로젝트」): its 태스크 in 번호 order, on a 보드 or
 * as a 그래프, narrowed by status, 종류 and 선행 작업, and a line that makes a new one in it.
 */
import { lazy, Suspense, useMemo, useState, type ReactElement } from "react";
import { useMutation } from "convex/react";
import { Link, useNavigate } from "@tanstack/react-router";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { isClosed } from "../../../convex/taskStatus";
import { localDate } from "~/lib/local-date";
import { EditLock, useEditLock } from "~/lib/connection";
import { useQuery, useQueryResult } from "~/lib/query-cache";
import { useNewIds } from "../drafts/new-ids";
import { useTaskEdits } from "../drafts/use-task-edits";
import { Icon } from "../layout/icons";
import { Bar, Loading, TitleBar } from "../layout/loading";
import { BACK_LINK, FOCUS_RING, ICON_BUTTON } from "../layout/ui";
import { KIND_OPTIONS, STATUS_LABEL } from "../tasks/labels";
import { BlockerChip, CONTROLS, FilterChip, FoldedGroup, NEW_TASK_PLACE, RowGroup, Segments } from "../tasks/list-controls";
import { NewTaskInput } from "../tasks/NewTaskInput";
import { ListControlsShape, TaskListShape } from "../tasks/shapes";
import { TaskRow, useOpenRows, useTaskSources } from "../tasks/TaskRow";
import {
  boardColumns,
  newTask,
  projectRows,
  withBlocked,
  withLatestBlockers,
  type Nested,
  type ProjectFilters,
  type Segment,
} from "../tasks/task-groups";
import { ProjectBoard, ProjectBoardShape } from "./ProjectBoard";
import { ProjectGraphShape } from "./graph/shape";
import { ProjectIcon } from "./ProjectIcon";
import { ProjectNotes, ProjectNoteRowsShape, ProjectNotesShape, NewProjectNote } from "./ProjectNotes";
import { ProjectMenu } from "./ProjectMenu";
import { useProjectView, ViewSwitch, type ProjectView } from "./project-view";
import { useOutsiders } from "./use-outsiders";
import { useProjectOf } from "./use-project-of";

type Page = NonNullable<FunctionReturnType<typeof api.projects.get>>;

/** Apart from the app's first load: it brings what lays out and moves a 그래프 (ADR-0039). */
const ProjectGraph = lazy(() => import("./graph/ProjectGraph").catch(() => ({ default: GraphMissing })));

// As wide and as tall as the screen: what is in it scrolls, not the page. What stands there while it loads is too.
const WHOLE =
  "flex h-full flex-col px-[32px] *:data-loading:flex *:data-loading:min-h-0 *:data-loading:flex-1 *:data-loading:flex-col";
const PAGE_OF_ROWS = "mx-auto max-w-[calc(var(--editor-measure)+96px)] px-[48px] pb-[120px] mobile:pb-[40px]";
const MAIN: Record<ProjectView, string> = {
  list: PAGE_OF_ROWS,
  board: WHOLE,
  graph: WHOLE,
  notes: PAGE_OF_ROWS,
};

export function ProjectPage({ projectId }: { projectId: string }): ReactElement {
  const { value: served, isFromDevice } = useQueryResult(api.projects.get, { projectId });
  const list = useQuery(api.tasks.list, {});
  // Asked for in every 보기, so that the 노트 are there at once, and out of the server's reach.
  const notes = useQuery(api.noteProjects.list, { projectId });
  const rows = useMemo(
    () => (isFromDevice ? withLatestBlockers(served?.rows ?? [], list) : (served?.rows ?? [])),
    [served, list, isFromDevice],
  );
  const { find, hasAllOpen } = useOutsiders(rows);
  const page = useMemo(
    () => served && { ...served, rows: withBlocked(rows, { find, hasAllOpen }) },
    [served, rows, find, hasAllOpen],
  );
  const [view, chooseView] = useProjectView(projectId);
  return (
    <main className={`pt-[32px] mobile:px-[20px] mobile:pt-[16px] ${MAIN[page === null ? "list" : view]}`}>
      <Link to="/projects" className={`${BACK_LINK} mb-[16px] shrink-0 self-start`}>
        <Icon name="chevronLeft" size={14} />
        프로젝트
      </Link>
      {page === undefined ? (
        <Loading>
          <div className="mb-[24px]">
            <div className="flex h-[40px] items-center mobile:h-[33px]">
              <TitleBar className="w-[40%]" />
            </div>
            <div className="mt-[6px] flex h-[34px] items-center justify-between pointer-coarse:h-[50px]">
              <Bar className="w-[92px]" />
              <div className="h-full w-[203px] mobile:w-[188px] rounded-lg bg-sidebar" />
            </div>
          </div>
          {view === "board" ? (
            <>
              <ListControlsShape chips={2} />
              <ProjectBoardShape />
            </>
          ) : view === "graph" ? (
            <>
              <ListControlsShape chips={2} makes={false} />
              <ProjectGraphShape />
            </>
          ) : view === "notes" ? (
            <ProjectNotesShape />
          ) : (
            <TaskListShape chips={2} />
          )}
        </Loading>
      ) : page === null ? (
        <p className="text-[14px] text-muted">이 프로젝트를 찾을 수 없습니다.</p>
      ) : (
        <EditLock on={isFromDevice}>
          <ProjectBody page={page} notes={notes ?? undefined} view={view} onChooseView={chooseView} />
        </EditLock>
      )}
    </main>
  );
}

function ProjectBody({
  page: { project, rows, cut },
  notes,
  view,
  onChooseView,
}: {
  page: Page;
  notes: FunctionReturnType<typeof api.noteProjects.list> | undefined;
  view: ProjectView;
  onChooseView: (view: ProjectView) => void;
}): ReactElement {
  const navigate = useNavigate();
  const taskEdits = useTaskEdits();
  const projectOf = useProjectOf();
  const [segment, setSegment] = useState<Segment>("all");
  const [filters, setFilters] = useState<ProjectFilters>({});
  const tasks = rows.map(({ task }) => task);

  const archived = project.archivedAt !== undefined;
  const today = localDate(new Date());
  const remaining = tasks.filter((task) => !isClosed(task.status)).length;
  const create = (title: string) => {
    const made = newTask(segment, { ...filters, project: project._id }, today);
    const { projectId: _, ...values } = made.task;
    taskEdits.make({ title, ...values, project: { id: project._id, name: project.name } });
    setFilters({ kind: made.filters.kind, blockers: made.filters.blockers });
  };
  return (
    <>
      <header className="mb-[24px]">
        <div className="flex items-start justify-between gap-[12px]">
          <h1 className="flex min-w-0 gap-[10px] text-[32px] leading-[1.25] font-bold tracking-[-0.025em] mobile:text-[26px]">
            <span className="flex h-[1.25em] shrink-0 items-center">
              <ProjectIcon color={projectOf(project._id)?.color} size={20} />
            </span>
            <span className="min-w-0 break-words">{project.name}</span>
          </h1>
          <ProjectMenu
            project={{ _id: project._id, name: project.name, archived }}
            triggerClassName={`mt-[6px] mobile:mt-[2px] ${ICON_BUTTON}`}
            onRemoved={() => void navigate({ to: "/projects" })}
          />
        </div>
        {/* As tall as the switch, which the placeholder keeps room for: on a phone the text takes two lines of 16px, or beside the wider one for touch three. */}
        <div className="mt-[6px] flex items-center justify-between gap-[12px]">
          <p className="text-[13px] leading-[16px] text-muted">
            {archived && "보관 중 · "}
            {view === "notes" ? (notes ? `노트 ${notes.notes.length}개` : "노트") : `열린 태스크 ${remaining}개`}
            {(view === "notes" ? notes?.cut : cut) && (
              <>
                {" · "}
                <span className="whitespace-nowrap">더 있을 수 있음</span>
              </>
            )}
          </p>
          <ViewSwitch view={view} onChoose={onChooseView} />
        </div>
      </header>

      {view === "notes" ? (
        <>
          {archived ? (
            <ArchivedLine projectId={project._id} what="노트" />
          ) : (
            <NewProjectNote project={{ id: project._id, name: project.name }} />
          )}
          {notes ? (
            <ProjectNotes {...notes} />
          ) : (
            <Loading>
              <ProjectNoteRowsShape />
            </Loading>
          )}
        </>
      ) : (
        <>
          <div className={CONTROLS}>
            <Segments tasks={tasks} total={tasks.length} chosen={segment} onChoose={setSegment} />
            <div className="flex flex-wrap gap-[8px]">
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
          {/* One made here has no tie, so the 그래프, which is only looked at, leaves the room to them. */}
          {view !== "graph" &&
            (archived ? (
              <ArchivedLine projectId={project._id} what="태스크" />
            ) : (
              <NewTaskInput
                field="projectTask"
                of={project._id}
                onCreate={create}
                className={`gap-[12px] pr-[10px] pl-[42px] text-[14px] mobile:pr-[12px] mobile:pl-[44px] ${NEW_TASK_PLACE}`}
              />
            ))}
          {tasks.length === 0 ? (
            <p className="text-[14px] text-muted">아직 태스크가 없습니다.</p>
          ) : view === "board" ? (
            <ProjectBoard
              projectId={project._id}
              allRows={rows}
              columns={boardColumns(rows, segment, filters)}
              today={today}
            />
          ) : view === "graph" ? (
            <Suspense
              fallback={
                <Loading>
                  <ProjectGraphShape />
                </Loading>
              }
            >
              <ProjectGraph projectId={project._id} rows={rows} segment={segment} filters={filters} />
            </Suspense>
          ) : (
            <ProjectRows rows={rows} segment={segment} filters={filters} today={today} />
          )}
        </>
      )}
    </>
  );
}

/** In the place of the line that makes a new one: the placeholder does not know yet which of the two comes. */
function ArchivedLine({ projectId, what }: { projectId: Id<"projects">; what: "태스크" | "노트" }): ReactElement {
  const setArchived = useMutation(api.projects.setArchived);
  const lock = useEditLock();
  return (
    <div className={`flex items-center gap-[12px] bg-sidebar pr-[6px] pl-[14px] text-[13px] text-muted ${NEW_TASK_PLACE}`}>
      <span className="min-w-0 flex-1 truncate">보관 중이라 새 {what}를 받지 않습니다</span>
      <button
        type="button"
        onClick={() => void setArchived({ projectId, archived: false }).catch(() => {})}
        {...lock}
        className={`touch-target h-[28px] shrink-0 rounded-md border border-border-strong px-[10px] text-[13px] text-foreground hover:bg-hover ${FOCUS_RING}`}
      >
        보관 해제
      </button>
    </div>
  );
}

/** The file of the 그래프 did not come: there is no network, or a new version took it away. */
const GraphMissing = (): ReactElement => (
  <p className="text-[14px] text-muted">그래프를 불러오지 못했습니다. 앱을 새로 고치면 다시 불러옵니다.</p>
);

function ProjectRows({
  rows,
  segment,
  filters,
  today,
}: {
  rows: Page["rows"];
  segment: Segment;
  filters: ProjectFilters;
  today: string;
}): ReactElement {
  const { keyOf } = useNewIds();
  const [closedOpen, setClosedOpen] = useState(false);
  const openRows = useOpenRows();
  const { source } = useTaskSources(rows.map(({ task }) => task));
  const { open, closed } = projectRows(rows, segment, filters);
  const row = ({ task, blocked, progress, depth }: Nested<Page["rows"][number]>) => (
    <TaskRow
      key={keyOf(task._id)}
      task={task}
      source={source(task)}
      depth={depth}
      today={today}
      blocked={blocked}
      progress={progress ?? undefined}
      isOpen={openRows.isOpen(keyOf(task._id))}
      onToggleOpen={() => openRows.toggle(keyOf(task._id))}
    />
  );
  const openLabel = segment === "all" || isClosed(segment) ? "열림" : STATUS_LABEL[segment];

  return (
    <>
      {open.length === 0 && closed.length === 0 && <p className="text-[14px] text-muted">조건에 맞는 태스크가 없습니다.</p>}
      {open.length > 0 && (
        <RowGroup label={openLabel} count={open.length}>
          {open.map(row)}
        </RowGroup>
      )}
      {closed.length > 0 &&
        (segment === "all" ? (
          <FoldedGroup label="닫힘" count={closed.length} open={closedOpen} onToggle={() => setClosedOpen((v) => !v)}>
            {closed.map(row)}
          </FoldedGroup>
        ) : (
          <RowGroup label={STATUS_LABEL[segment]} count={closed.length}>
            {closed.map(row)}
          </RowGroup>
        ))}
    </>
  );
}
