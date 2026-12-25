/**
 * A 프로젝트's 태스크 as a 그래프 of what waits on what (DESIGN.md 「프로젝트
 * 그래프」, ADR-0039). It is only looked at: each 태스크 is a link to its page.
 * The links are a list in reading order, and each says what comes before and
 * after it, so a screen reader hears of the ties the lines draw.
 */

import { Link } from "@tanstack/react-router";
import type { FunctionReturnType } from "convex/server";
import {
  type KeyboardEvent,
  type MouseEvent,
  memo,
  type ReactElement,
  type ReactNode,
  useCallback,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { known } from "~/lib/known.ts";
import { useQuery } from "~/lib/query-cache.tsx";
import { api } from "../../../../convex/_generated/api.js";
import type { Doc, Id } from "../../../../convex/_generated/dataModel.js";
import { isClosed, type Status } from "../../../../convex/taskStatus.ts";
import { useNewIds } from "../../drafts/new-ids.ts";
import { Icon } from "../../layout/icons.tsx";
import { Loading } from "../../layout/loading.tsx";
import { BUTTON, FOCUS_RING, ICON_BUTTON } from "../../layout/ui.ts";
import { STATUS_LABEL, taskNumber } from "../../tasks/labels.ts";
import { Count } from "../../tasks/list-controls.tsx";
import { StatusBox } from "../../tasks/status-menu.tsx";
import { inProjectView, type ProjectFilters, projectRows, type Segment } from "../../tasks/task-groups.ts";
import { ProjectIcon, WholeName } from "../ProjectIcon.tsx";
import { useOutsiders } from "../use-outsiders.ts";
import { useProjectOf } from "../use-project-of.ts";
import { type GraphLayout, layoutGraph, type Point } from "./layout.ts";
import { GRAPH_ROOM, NODE_HEIGHT, NODE_WIDTH, ProjectGraphShape } from "./shape.tsx";
import { type GraphEdge, type GraphNode, lineOf, type Neighbors, neighborsOf, taskGraph } from "./task-graph.ts";
import { useViewport } from "./use-viewport.ts";

type TaskId = Id<"tasks">;
type Row = NonNullable<FunctionReturnType<typeof api.projects.get>>["rows"][number];
type Node = GraphNode<Row>;

/** The 프로젝트 whose closed 태스크 are all shown, until the app closes, as the place in the 그래프 is kept. */
const withClosed = new Set<string>();

export default function ProjectGraph({
  projectId,
  rows,
  segment,
  filters,
}: {
  projectId: Id<"projects">;
  rows: readonly Row[];
  segment: Segment;
  filters: ProjectFilters;
}): ReactElement {
  const { find, isWaiting } = useOutsiders(rows);
  const [wantsClosed, setWantsClosed] = useState(() => withClosed.has(projectId));
  const isClosedAsked = segment !== "all" && isClosed(segment);
  if (isWaiting) {
    return (
      <Loading>
        <ProjectGraphShape />
      </Loading>
    );
  }

  const showsClosed = wantsClosed || isClosedAsked;
  const { nodes, edges, apart, hidden } = taskGraph(rows, find, showsClosed);
  const isNarrowed = segment !== "all" || filters.kind !== undefined || filters.blockers !== undefined;
  const own = nodes.flatMap(({ row, blocked }) => (row ? { ...row, blocked } : []));
  const matching = isNarrowed ? new Set(inProjectView(own, segment, filters).map(({ task }) => task._id)) : undefined;
  const closedToggle = !isClosedAsked && (hidden > 0 || wantsClosed) && (
    <button
      type="button"
      aria-pressed={wantsClosed}
      onClick={() => {
        if (!withClosed.delete(projectId)) {
          withClosed.add(projectId);
        }
        setWantsClosed(!wantsClosed);
      }}
      className={`h-[28px] shrink-0 rounded-md px-[8px] text-[13px] hover:bg-hover hover:text-foreground pointer-coarse:h-[44px] ${FOCUS_RING} ${wantsClosed ? "bg-selected text-foreground" : "text-muted"}`}
    >
      {wantsClosed ? "닫힌 태스크도 모두 보는 중" : `닫힌 태스크 ${hidden}개 더 보기`}
    </button>
  );
  const apartList = <Apart rows={apart} segment={segment} filters={filters} isAlone={nodes.length === 0} />;
  if (nodes.length === 0) {
    return (
      <div className="flex min-h-[360px] flex-1 flex-col gap-[12px] pb-[24px] mobile:pb-[16px]">
        <div className="flex flex-wrap items-center justify-between gap-[8px]">
          <p className="text-[14px] text-muted">
            {rows.some(({ task }) => task.blockedBy?.length)
              ? "선행 작업으로 이어진 열린 태스크가 없습니다."
              : "아직 선행 작업으로 이어진 태스크가 없습니다. 태스크 화면에서 선행 작업을 더하면 여기에 그려집니다."}
          </p>
          {closedToggle}
        </div>
        {apartList}
      </div>
    );
  }
  return (
    <div className={GRAPH_ROOM}>
      <div className="flex min-w-0 flex-1 flex-col gap-[12px] @min-[860px]/graph:flex-row">
        <Canvas projectId={projectId} nodes={nodes} edges={edges} matching={matching}>
          {closedToggle}
        </Canvas>
        {apartList}
      </div>
    </div>
  );
}

const NODE = { width: NODE_WIDTH, height: NODE_HEIGHT };
/** Below this a title cannot be read. */
const READABLE_SCALE = 0.8;

/** The one chosen with a key or a finger. */
interface Picked {
  id: TaskId;
  by: "key" | "finger";
}

function Canvas({
  projectId,
  nodes,
  edges,
  matching,
  children,
}: {
  projectId: string;
  nodes: readonly Node[];
  edges: readonly GraphEdge[];
  /** Those the filters leave. Undefined when there is none. */
  matching: ReadonlySet<TaskId> | undefined;
  /** What else goes on the line with the zoom buttons. */
  children: ReactNode;
}): ReactElement {
  const frame = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const arrow = useId();
  // Only the ties move anything. A new title or status leaves all where it is.
  const ties = JSON.stringify({ ids: nodes.map(({ id }) => id), edges });
  const { layout, neighbors } = useMemo(() => {
    const tied: { ids: TaskId[]; edges: GraphEdge[] } = JSON.parse(ties);
    return { layout: layoutGraph(tied.ids, tied.edges), neighbors: neighborsOf(tied.edges) };
  }, [ties]);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const ordered = layout.columns.flat().map((id) => known(byId.get(id), "a 태스크 of the 그래프"));

  const start = firstLook(ordered, neighbors);
  const view = useViewport(projectId, { frame, layer }, layout, {
    first: placeOf(start.id, layout),
    node: NODE,
    least: READABLE_SCALE,
  });

  const [hovered, setHovered] = useState<TaskId | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const active = [hovered, picked?.id].find((id) => id !== undefined && id !== null && byId.has(id));
  const line = useMemo(() => (active ? lineOf(active, neighbors) : undefined), [active, neighbors]);
  const lit = line ?? matching;
  const byFinger = picked?.by === "finger" ? byId.get(picked.id) : undefined;

  const reveal = useCallback(
    (id: TaskId) => view.reveal({ ...placeOf(id, layout), width: NODE_WIDTH, height: NODE_HEIGHT }),
    [layout, view],
  );

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const from = (event.target as HTMLElement).closest<HTMLElement>("[data-node]")?.dataset.node as TaskId | undefined;
    const to =
      from && !event.altKey && !event.metaKey && !event.ctrlKey ? stepFrom(from, event.key, layout, neighbors) : null;
    if (!to) {
      return;
    }
    event.preventDefault();
    frame.current?.querySelector<HTMLElement>(`[data-node="${to}"] a`)?.focus({ preventScroll: true });
  };

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-clip rounded-xl border bg-canvas">
      <div className="flex shrink-0 items-center gap-[2px] border-b p-[4px] pointer-coarse:min-h-[46px] pointer-coarse:gap-[16px] pointer-coarse:py-0 pointer-coarse:pr-[12px]">
        {children}
        <span className="min-w-0 flex-1 truncate px-[8px] text-[12px] text-subtle">
          {matching?.size === 0 && "조건에 맞는 태스크 없음"}
        </span>
        <button type="button" aria-label="축소" title="축소" onClick={() => view.zoomBy(-1)} className={ICON_BUTTON}>
          <Icon name="minus" size={16} />
        </button>
        <button type="button" aria-label="확대" title="확대" onClick={() => view.zoomBy(1)} className={ICON_BUTTON}>
          <Icon name="plus" size={16} />
        </button>
        <button type="button" aria-label="모두 보기" title="모두 보기" onClick={view.fit} className={ICON_BUTTON}>
          <Icon name="maximize" size={16} />
        </button>
      </div>
      {/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: The links in it take the focus; the arrow keys and a press beside them come up to here. */}
      {/* biome-ignore lint/a11y/useSemanticElements: A fieldset lays out what is in it by a box of its own, which this frame is dragged and zoomed in. */}
      <div
        ref={frame}
        role="group"
        aria-label="그래프"
        onKeyDown={onKeyDown}
        onClick={(event) => {
          if (!(event.target as HTMLElement).closest("[data-node]")) {
            setPicked(null);
          }
        }}
        className="relative min-h-0 flex-1 cursor-grab touch-none overflow-clip select-none active:cursor-grabbing"
      >
        <div
          ref={layer}
          className="absolute top-0 left-0 origin-top-left"
          style={{ width: layout.width, height: layout.height }}
        >
          <svg aria-hidden="true" width={layout.width} height={layout.height} className="absolute overflow-visible">
            <defs>
              {(["idle", "lit"] as const).map((look) => (
                <marker
                  key={look}
                  id={`${arrow}-${look}`}
                  viewBox="0 0 8 8"
                  refX="7"
                  refY="4"
                  markerWidth="8"
                  markerHeight="8"
                  markerUnits="userSpaceOnUse"
                  orient="auto"
                >
                  <path d="M0,0L8,4L0,8Z" className={look === "lit" ? "fill-accent" : "fill-subtle"} />
                </marker>
              ))}
            </defs>
            {edges.map(({ from, to }, i) => {
              const isLit = line?.has(from) && line.has(to);
              const isOver = isClosed(known(byId.get(from), "a 선행 작업 of the 그래프").status);
              const isFaded = lit && !(lit.has(from) && lit.has(to));
              const idleLook = isOver && !isLit ? "opacity-45" : "";
              return (
                <path
                  key={`${from} ${to}`}
                  d={layout.paths[i]}
                  fill="none"
                  strokeWidth={isLit ? 2 : 1.25}
                  markerEnd={`url(#${arrow}-${isLit ? "lit" : "idle"})`}
                  className={`${isLit ? "stroke-accent" : "stroke-subtle"} ${isFaded ? "opacity-15" : idleLook}`}
                />
              );
            })}
          </svg>
          <ol>
            {ordered.map((node) => (
              <NodeCard
                key={node.id}
                id={node.id}
                {...looks(node)}
                place={placeOf(node.id, layout)}
                before={titles(neighbors.before.get(node.id), byId)}
                after={titles(neighbors.after.get(node.id), byId)}
                isDim={lit !== undefined && !lit.has(node.id)}
                isActive={active === node.id}
                isPicked={picked?.id === node.id}
                onHover={setHovered}
                onPick={setPicked}
                onReveal={reveal}
              />
            ))}
          </ol>
        </div>
      </div>
      {byFinger ? (
        <div className="absolute inset-x-[8px] bottom-[8px] flex items-center gap-[12px] rounded-lg border bg-surface py-[8px] pr-[8px] pl-[14px] shadow-popover">
          <p className="min-w-0 flex-1 text-[13px]">
            <span className="line-clamp-2 break-keep wrap-anywhere">{looks(byFinger).title}</span>
            <span className="text-[12px] text-muted">
              선행 작업 {neighbors.before.get(byFinger.id)?.length ?? 0} · 다음 작업{" "}
              {neighbors.after.get(byFinger.id)?.length ?? 0}
            </span>
          </p>
          <Link to="/tasks/$taskId" params={{ taskId: byFinger.id }} className={`${BUTTON} flex items-center`}>
            열기
          </Link>
        </div>
      ) : null}
    </div>
  );
}

const placeOf = (id: TaskId, { places }: GraphLayout): Point => known(places.get(id), "the place of a 태스크");

/** Of those that can go on now, the one the most is tied to. */
function firstLook(nodes: readonly Node[], neighbors: Neighbors): Node {
  const going = nodes.filter(({ status, blocked }) => !isClosed(status) && status !== "draft" && !blocked);
  const ties = new Map(going.map(({ id }) => [id, lineOf(id, neighbors).size]));
  const tiesOf = ({ id }: Node) => known(ties.get(id), "how much a 태스크 is tied to");
  return going.reduce((most, node) => (tiesOf(node) > tiesOf(most) ? node : most), going[0] ?? nodes[0]);
}

/** The 태스크 an arrow key goes to: along a line, or up and down a column. */
function stepFrom(id: TaskId, key: string, layout: GraphLayout, { before, after }: Neighbors): TaskId | null {
  const { y } = placeOf(id, layout);
  const far = (other: TaskId) => Math.abs(placeOf(other, layout).y - y);
  const nearest = (ids: readonly TaskId[] = []) => [...ids].sort((a, b) => far(a) - far(b))[0] ?? null;
  if (key === "ArrowLeft") {
    return nearest(before.get(id));
  }
  if (key === "ArrowRight") {
    return nearest(after.get(id));
  }
  if (key !== "ArrowUp" && key !== "ArrowDown") {
    return null;
  }
  const column = known(
    layout.columns.find((ids) => ids.includes(id)),
    "the column of a 태스크",
  );
  return column[column.indexOf(id) + (key === "ArrowUp" ? -1 : 1)] ?? null;
}

const titles = (ids: readonly TaskId[] | undefined, byId: ReadonlyMap<TaskId, Node>): string =>
  (ids ?? []).map((id) => looks(known(byId.get(id), "a 태스크 tied to another")).title).join(", ");

interface Looks {
  title: string;
  status: Status;
  blocked: boolean;
  number: string | undefined;
  /** Of one that is not of this 프로젝트: the one it is of, null for none, "ask" while that is not known. */
  elsewhere: Id<"projects"> | null | "ask" | undefined;
}

function looks({ row, outsider, status, blocked }: Node): Looks {
  if (row) {
    const { task } = row;
    return { title: task.title, status, blocked, number: numberOf(task), elsewhere: undefined };
  }
  const { title, task } = outsider;
  const elsewhere = task ? (task.projectId ?? task.followedProjectId ?? null) : "ask";
  return { title, status, blocked, number: task ? numberOf(task) : undefined, elsewhere };
}

const numberOf = (task: Pick<Doc<"tasks">, "number" | "projectId">) =>
  task.projectId === undefined ? undefined : taskNumber(task);

const stateOf = (status: Status, blocked: boolean) => (status === "todo" && !blocked ? "시작 가능" : STATUS_LABEL[status]);

/** What a 태스크's state looks like from afar, where its words are too small to read. */
const faceOf = (status: Status, blocked: boolean): string => {
  if (isClosed(status)) {
    return "border-border bg-sidebar";
  }
  if (status === "todo" && !blocked) {
    return "border-accent bg-accent-subtle";
  }
  return "border-border-strong bg-canvas";
};

const NodeCard = memo(function GraphNodeCard({
  id,
  title,
  status,
  blocked,
  number,
  elsewhere,
  place,
  before,
  after,
  isDim,
  isActive,
  isPicked,
  onHover,
  onPick,
  onReveal,
}: Looks & {
  id: TaskId;
  place: Point;
  before: string;
  after: string;
  isDim: boolean;
  isActive: boolean;
  isPicked: boolean;
  onHover: (id: TaskId | null) => void;
  onPick: (picked: Picked | null) => void;
  onReveal: (id: TaskId) => void;
}): ReactElement {
  const pointer = useRef("");
  // A finger cannot point without pressing: the first press shows the line, and the next opens it.
  const onClick = (event: MouseEvent) => {
    if (pointer.current !== "touch" || isPicked) {
      return;
    }
    event.preventDefault();
    onPick({ id, by: "finger" });
  };
  return (
    <li
      data-node={id}
      style={{ transform: `translate(${place.x}px,${place.y}px)`, width: NODE_WIDTH, height: NODE_HEIGHT }}
      className={`absolute top-0 left-0 ${isDim ? "opacity-25" : ""}`}
    >
      <Link
        to="/tasks/$taskId"
        params={{ taskId: id }}
        draggable={false}
        title={title}
        onPointerDown={(event) => {
          pointer.current = event.pointerType;
        }}
        // Not when it comes under a pointer at rest, as the keys bring others into view.
        onPointerMove={({ pointerType, movementX, movementY }) =>
          pointerType === "mouse" && (movementX !== 0 || movementY !== 0) && onHover(id)
        }
        onPointerLeave={(event) => event.pointerType === "mouse" && onHover(null)}
        onFocus={(event) => {
          if (!event.currentTarget.matches(":focus-visible")) {
            return;
          }
          onHover(null);
          onPick({ id, by: "key" });
          onReveal(id);
        }}
        onBlur={() => isPicked && pointer.current !== "touch" && onPick(null)}
        onClick={onClick}
        className={`flex size-full cursor-pointer flex-col gap-[2px] rounded-lg border px-[10px] pt-[7px] ${faceOf(status, blocked)} ${FOCUS_RING} ${
          isActive ? "ring-2 ring-accent" : ""
        }`}
      >
        <span className="flex h-[20px] items-center gap-[6px] text-[12px]">
          <StatusBox status={status} size="sm" />
          <span className={`shrink-0 ${status === "todo" && !blocked ? "font-semibold text-accent-fg" : "text-muted"}`}>
            {stateOf(status, blocked)}
          </span>
          {blocked ? (
            <span className="flex shrink-0 items-center gap-[3px] font-semibold text-warning">
              <Icon name="ban" size={12} />
              막힘
            </span>
          ) : null}
          <span className="ml-auto flex min-w-0 items-center gap-[4px] text-subtle tabular-nums">
            {elsewhere === "ask" ? <AskedPlace taskId={id} /> : elsewhere !== undefined && <Home projectId={elsewhere} />}
            {number !== undefined && <span className="shrink-0">{number}</span>}
          </span>
        </span>
        <span
          className={`line-clamp-2 text-[14px] leading-[1.35] break-keep wrap-anywhere ${isClosed(status) ? "text-subtle" : "text-foreground"}`}
        >
          {title}
        </span>
        <span className="sr-only">
          {before ? `. 선행 작업: ${before}` : null}
          {after ? `. 다음 작업: ${after}` : null}
        </span>
      </Link>
    </li>
  );
});

/** The 프로젝트 one from elsewhere is of. */
function Home({ projectId }: { projectId: Id<"projects"> | null }): ReactElement {
  const project = useProjectOf()(projectId ?? undefined);
  return (
    <>
      {project && <ProjectIcon color={project.color} />}
      <WholeName name={projectId === null ? "프로젝트 없음" : (project?.name ?? "")} />
    </>
  );
}

/** Of one closed so long ago that `tasks.list` lacks it, with its 번호. */
function AskedPlace({ taskId }: { taskId: TaskId }): ReactElement | null {
  const page = useQuery(api.tasks.get, { taskId });
  if (!page) {
    return null;
  }
  return (
    <>
      <Home projectId={page.project?._id ?? page.followedProject?._id ?? null} />
      {page.task.projectId ? <span className="shrink-0">{taskNumber(page.task)}</span> : null}
    </>
  );
}

/** The 태스크 with no tie, beside the 그래프, or folded below it where there is no room. */
function Apart({
  rows,
  segment,
  filters,
  isAlone,
}: {
  rows: readonly Row[];
  segment: Segment;
  filters: ProjectFilters;
  /** There is no 그래프 to stand beside. */
  isAlone: boolean;
}): ReactElement | null {
  const { keyOf } = useNewIds();
  const [chosen, setChosen] = useState<boolean>();
  const isOpen = chosen ?? isAlone;
  const { open, closed } = projectRows(rows, segment, filters);
  const listed = [...open, ...closed];
  if (rows.length === 0) {
    return null;
  }
  return (
    <section
      aria-label="선행 관계 없음"
      className={`flex flex-col rounded-xl bg-sidebar @min-[860px]/graph:w-[272px] ${
        isAlone ? "min-h-0" : `shrink-0 ${isOpen ? "max-h-[45%] @min-[860px]/graph:max-h-none" : ""}`
      }`}
    >
      <h2 className="shrink-0 text-[12px] font-semibold text-muted">
        <span className="hidden h-[34px] items-center gap-[8px] px-[12px] @min-[860px]/graph:flex">
          선행 관계 없음
          <Count n={listed.length} />
        </span>
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={() => setChosen(!isOpen)}
          className={`flex h-[34px] w-full items-center gap-[4px] rounded-xl px-[8px] hover:text-foreground pointer-coarse:h-[44px] @min-[860px]/graph:hidden ${FOCUS_RING}`}
        >
          <Icon name={isOpen ? "chevronDown" : "chevronRight"} size={14} />
          선행 관계 없음
          <Count n={listed.length} />
        </button>
      </h2>
      <ul
        aria-label="선행 관계 없음"
        className={`min-h-0 flex-1 overflow-y-auto px-[4px] pb-[8px] @min-[860px]/graph:block ${isOpen ? "" : "hidden"}`}
      >
        {listed.map(({ task, blocked, depth }) => (
          <li key={keyOf(task._id)}>
            <Link
              to="/tasks/$taskId"
              params={{ taskId: task._id }}
              title={task.title}
              style={{ paddingLeft: 8 + Math.min(depth, 5) * 14 }}
              className={`flex h-[32px] items-center gap-[8px] rounded-md pr-[8px] text-[13px] hover:bg-hover pointer-coarse:h-[44px] ${FOCUS_RING}`}
            >
              <StatusBox status={task.status} size="sm" />
              {numberOf(task) && <span className="shrink-0 text-[12px] text-subtle tabular-nums">{numberOf(task)}</span>}
              <span className={`min-w-0 flex-1 truncate ${isClosed(task.status) ? "text-subtle" : ""}`}>{task.title}</span>
              <span
                className={`shrink-0 text-[12px] ${task.status === "todo" && !blocked ? "font-semibold text-accent-fg" : "text-muted"}`}
              >
                {stateOf(task.status, blocked)}
              </span>
            </Link>
          </li>
        ))}
        {listed.length === 0 && <li className="px-[8px] text-[12px] text-subtle">조건에 맞는 태스크 없음</li>}
      </ul>
    </section>
  );
}
