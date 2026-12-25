/**
 * The 노트 그래프, drawn (DESIGN.md 「노트 그래프」, ADR-0047). What is always
 * there is drawn once for each zoom, and what is pointed at is drawn over it,
 * so that pointing draws a few 노트 and not a thousand. A pointer takes the
 * 노트 nearest to it, as from afar one is smaller than a finger. It is an image
 * to a screen reader: the list beside it says the same.
 */

import { Link, useNavigate } from "@tanstack/react-router";
import { type MouseEvent, memo, type PointerEvent, type ReactElement, useEffect, useMemo, useRef, useState } from "react";
import type { Id } from "../../../../convex/_generated/dataModel.js";
import { useNewIds } from "../../drafts/new-ids.ts";
import { Icon } from "../../layout/icons.tsx";
import { Spinner } from "../../layout/loading.tsx";
import { BUTTON, ICON_BUTTON } from "../../layout/ui.ts";
import { useViewport } from "../../projects/graph/use-viewport.ts";
import { COLOR_CLASS, ProjectIcon, ProjectName } from "../../projects/ProjectIcon.tsx";
import { useProjectOf } from "../../projects/use-project-of.ts";
import { noteName } from "../note-name.ts";
import { layoutNotes, type NoteLayout } from "./layout.ts";
import { type Dot, growthAt, LABEL_GAP, LABEL_SIZE, type Label, labelsAt, radiusOf } from "./looks.ts";
import { type GraphNode, type NoteGraph, neighborsOf } from "./note-graph.ts";

type NoteId = Id<"notes">;

/** How far from a 노트, on the screen, a press still means it. */
const REACH = { mouse: 8, finger: 22 };
/** Places are the middles of the 노트, so there is nothing to add to them. */
const POINT = { width: 0, height: 0 };
const LEGEND_LIMIT = 6;

interface DrawnNote extends Dot {
  id: NoteId;
  ties: number;
  color: string;
  isDaily: boolean;
}

interface Props {
  /** What this 그래프 is of. The place looked at is kept for each. */
  place: string;
  graph: NoteGraph;
  center: NoteId | undefined;
}

/** The last one laid out, until the app closes: coming back from a 노트 finds it at once and as it was. */
let last: { place: string; ties: string; layout: NoteLayout } | undefined;

/** Undefined until there is one. When the ties change it is the one before until the new one is there. */
function useNoteLayout(place: string, graph: NoteGraph): NoteLayout | undefined {
  const ids = graph.nodes.map(({ note }) => note._id);
  const pairs = graph.ties;
  // A new title leaves all where it is, so this and not the 그래프 says when to lay it out.
  const ties = JSON.stringify([ids, pairs]);
  const [shown, setShown] = useState(() => (last?.place === place ? last : undefined));
  // biome-ignore lint/correctness/useExhaustiveDependencies(ids): `ties` says when they are others.
  // biome-ignore lint/correctness/useExhaustiveDependencies(pairs): The same.
  useEffect(() => {
    const before = last?.place === place ? last : undefined;
    if (before?.ties === ties) {
      return setShown(before);
    }
    const gone = new AbortController();
    void layoutNotes(ids, pairs, { before: before?.layout, signal: gone.signal }).then((layout) => {
      if (layout !== null) {
        last = { place, ties, layout };
        setShown(last);
      }
    });
    return () => gone.abort();
  }, [place, ties]);
  return shown?.layout;
}

export default function NoteGraphCanvas(props: Props): ReactElement {
  const layout = useNoteLayout(props.place, props.graph);
  return layout ? <Drawing {...props} layout={layout} /> : <Spinner size={20} className="flex-1" />;
}

function Drawing({ place, graph, center, layout }: Props & { layout: NoteLayout }): ReactElement {
  const frame = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const projectOf = useProjectOf();
  const { idOf } = useNewIds();
  /** How large it is drawn, once that has come to rest. */
  const [scale, setScale] = useState<number>();
  const growth = growthAt(scale ?? 1);

  const byId = useMemo(() => new Map(graph.nodes.map((node) => [node.note._id, node])), [graph]);
  // Those most tied first, the first to be named.
  const dots = useMemo(() => {
    const drawn = graph.nodes.flatMap((node): DrawnNote[] => {
      const at = layout.places.get(node.note._id);
      const color = projectOf(node.note.projectId)?.color;
      return at ? [{ ...dotOf(node, growth), ...at, color: color ? COLOR_CLASS[color] : "text-subtle" }] : [];
    });
    return drawn.sort((a, b) => Number(b.id === center) - Number(a.id === center) || b.ties - a.ties);
  }, [graph, layout, growth, projectOf, center]);
  const labels = useMemo(() => (scale === undefined ? [] : labelsAt(dots, scale)), [dots, scale]);
  const lines = useMemo(() => linesOf(graph.ties, layout), [graph, layout]);

  const middle = { x: layout.width / 2, y: layout.height / 2 };
  const view = useViewport(place, { frame, layer }, layout, {
    first: (center && layout.places.get(center)) ?? middle,
    node: POINT,
    onRest: setScale,
  });

  const [hovered, setHovered] = useState<NoteId | null>(null);
  const [picked, setPicked] = useState<NoteId | null>(null);
  // One made here may have got its real id since.
  const nodeOf = (id: NoteId | null) => (id === null ? undefined : byId.get(idOf(id)));
  const active = nodeOf(hovered ?? picked);
  const byFinger = nodeOf(picked);

  const pointer = useRef("mouse");
  const nearest = (event: MouseEvent, reach: number): DrawnNote | undefined => {
    const at = view.at(event.clientX, event.clientY);
    let found: DrawnNote | undefined;
    let least = Number.POSITIVE_INFINITY;
    for (const dot of dots) {
      const away = Math.hypot(dot.x - at.x, dot.y - at.y);
      if (away < least && away <= Math.max(dot.radius, reach / at.scale)) {
        [found, least] = [dot, away];
      }
    }
    return found;
  };
  const onPointerMove = (event: PointerEvent) => {
    if (event.pointerType === "mouse" && event.buttons === 0) {
      setHovered(nearest(event, REACH.mouse)?.id ?? null);
    }
  };
  const onClick = (event: MouseEvent) => {
    // A new tab is the browser's to open, from the link of the 노트.
    if (event.metaKey || event.ctrlKey || event.shiftKey) {
      return;
    }
    event.preventDefault();
    const isFinger = pointer.current !== "mouse";
    const id = nearest(event, isFinger ? REACH.finger : REACH.mouse)?.id ?? null;
    // A finger cannot point without pressing: the first press says which it is, and the next opens it.
    if (id === null || (isFinger && byFinger?.note._id !== id)) {
      setPicked(id);
    } else {
      void navigate({ to: "/notes/$noteId", params: { noteId: id } });
    }
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: To who cannot point at it, it is an image, and the list does what it does. */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: The keyboard opens a 노트 from the list, which has every one of them. */}
      <div
        ref={frame}
        role="img"
        aria-label={`노트 ${graph.nodes.length}개가 이어진 그래프. 목록 보기에서 같은 연결을 읽을 수 있습니다.`}
        onPointerDown={(event) => {
          pointer.current = event.pointerType;
        }}
        onPointerMove={onPointerMove}
        onPointerLeave={() => setHovered(null)}
        onClick={onClick}
        className={`relative min-h-0 flex-1 touch-none overflow-clip select-none ${
          hovered === null ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"
        }`}
      >
        <div
          ref={layer}
          className="absolute top-0 left-0 origin-top-left"
          style={{ width: layout.width, height: layout.height }}
        >
          {/* biome-ignore lint/a11y/noSvgWithoutTitle: The `role="img"` around it says what it is. */}
          <svg width={layout.width} height={layout.height} className="absolute overflow-visible">
            <Everything
              dots={dots}
              lines={lines}
              labels={labels}
              scale={scale ?? 1}
              center={center}
              isDim={active !== undefined}
            />
            {active && <Pointed node={active} dots={dots} layout={layout} scale={scale ?? 1} />}
          </svg>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-[2px] border-t p-[4px] pointer-coarse:min-h-[46px] pointer-coarse:gap-[16px] pointer-coarse:py-0 pointer-coarse:pr-[12px]">
        <Legend nodes={graph.nodes} active={active?.note.projectId} />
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
      {byFinger && <Chosen node={byFinger} />}
    </div>
  );
}

function dotOf({ note, to, from }: GraphNode, growth: number): Omit<DrawnNote, "x" | "y" | "color"> {
  const ties = neighborsOf({ note, to, from }).size;
  const title = noteName(note.title, note.isDailyNote);
  return { id: note._id, title, ties, radius: radiusOf(ties, growth), isDaily: note.isDailyNote };
}

const linesOf = (ties: readonly (readonly [string, string])[], { places }: NoteLayout): string =>
  ties
    .map(([a, b]) => {
      const [from, to] = [places.get(a), places.get(b)];
      return from && to ? `M${from.x},${from.y}L${to.x},${to.y}` : "";
    })
    .join("");

const Everything = memo(function WholeGraph({
  dots,
  lines,
  labels,
  scale,
  center,
  isDim,
}: {
  dots: readonly DrawnNote[];
  lines: string;
  labels: readonly Label[];
  scale: number;
  center: NoteId | undefined;
  isDim: boolean;
}): ReactElement {
  return (
    <>
      <path
        d={lines}
        fill="none"
        strokeWidth={1.25 / scale}
        className={`stroke-border-strong ${isDim ? "opacity-40" : ""}`}
      />
      <g className={isDim ? "opacity-25" : ""}>
        <Dots dots={dots} scale={scale} ring={center} />
        <Names labels={labels} scale={scale} />
      </g>
    </>
  );
});

/** One 노트 and what it is tied to, over all the rest. */
function Pointed({
  node,
  dots,
  layout,
  scale,
}: {
  node: GraphNode;
  dots: readonly DrawnNote[];
  layout: NoteLayout;
  scale: number;
}): ReactElement {
  const { _id: id } = node.note;
  const near = neighborsOf(node);
  const shown = dots
    .filter((each) => each.id === id || near.has(each.id))
    .sort((a, b) => Number(b.id === id) - Number(a.id === id));
  const dot = shown.find((each) => each.id === id);
  return (
    <g data-pointed={id} className="pointer-events-none">
      <path
        d={linesOf(
          [...near].map((other) => [id, other]),
          layout,
        )}
        fill="none"
        strokeWidth={2 / scale}
        className="stroke-accent"
      />
      <Dots dots={shown} scale={scale} ring={id} />
      <Names labels={labelsAt(shown, scale)} scale={scale} isStrong={true} />
      {dot && (
        // As far as a press means this one, so that the browser's own ways with a link reach as far.
        <a href={`/notes/${id}`} tabIndex={-1} draggable={false}>
          <circle
            cx={dot.x}
            cy={dot.y}
            r={Math.max(dot.radius, REACH.mouse / scale)}
            className="pointer-events-auto fill-transparent"
          />
        </a>
      )}
    </g>
  );
}

const Dots = memo(function EveryDot({
  dots,
  scale,
  ring,
}: {
  dots: readonly DrawnNote[];
  scale: number;
  ring: NoteId | undefined;
}): ReactElement {
  const { keyOf } = useNewIds();
  return (
    <>
      {dots.map(({ id, x, y, radius, color, isDaily, title }) => (
        // Only for the browser's own ways with a link. The keyboard has the list.
        <a key={keyOf(id)} href={`/notes/${id}`} tabIndex={-1} draggable={false} data-note={title} className={color}>
          {id === ring && (
            <circle cx={x} cy={y} r={radius + 4 / scale} fill="none" strokeWidth={2 / scale} className="stroke-accent" />
          )}
          <circle
            cx={x}
            cy={y}
            r={isDaily ? radius - 1 : radius}
            strokeWidth={isDaily ? 2 : 0}
            stroke="currentColor"
            className={isDaily ? "fill-canvas" : "fill-current"}
          />
        </a>
      ))}
    </>
  );
});

function Names({
  labels,
  scale,
  isStrong = false,
}: {
  labels: readonly Label[];
  scale: number;
  isStrong?: boolean;
}): ReactElement {
  const { keyOf } = useNewIds();
  return (
    <g
      fontSize={LABEL_SIZE / scale}
      strokeWidth={3 / scale}
      textAnchor="middle"
      className={`pointer-events-none stroke-canvas [paint-order:stroke] ${isStrong ? "fill-foreground" : "fill-muted"}`}
    >
      {labels.map(({ id, text, x, y }) => (
        <text key={keyOf(id)} x={x} y={y + (LABEL_GAP + LABEL_SIZE) / scale}>
          {text}
        </text>
      ))}
    </g>
  );
}

/** Whose color is which: a color alone never says the 프로젝트 (DESIGN.md 「프로젝트 색」). */
function Legend({ nodes, active }: { nodes: readonly GraphNode[]; active: Id<"projects"> | undefined }): ReactElement {
  const projectOf = useProjectOf();
  const counts = new Map<Id<"projects">, number>();
  for (const { note } of nodes) {
    if (note.projectId) {
      counts.set(note.projectId, (counts.get(note.projectId) ?? 0) + 1);
    }
  }
  const projects = [...counts].sort(([, a], [, b]) => b - a).flatMap(([id]) => projectOf(id) ?? []);
  // One there was no room for is named while a 노트 of it is pointed at.
  const pointed = projects.slice(LEGEND_LIMIT).find(({ _id }) => _id === active);
  return (
    <ul
      aria-label="점의 색"
      className="flex min-w-0 flex-1 flex-wrap items-center gap-x-[12px] px-[8px] text-[12px] text-muted"
    >
      {projects.slice(0, LEGEND_LIMIT).map((project) => (
        <li key={project._id} className="flex max-w-full min-w-0">
          <ProjectName project={project} />
        </li>
      ))}
      {projects.length > LEGEND_LIMIT && (
        <li className="flex max-w-full min-w-0">
          {pointed ? <ProjectName project={pointed} /> : `외 ${projects.length - LEGEND_LIMIT}개`}
        </li>
      )}
      {projects.length > 0 && nodes.some(({ note }) => !(note.projectId || note.isDailyNote)) && (
        <li className="flex items-center gap-[3px]">
          <ProjectIcon color={undefined} size={12} />
          프로젝트 없음
        </li>
      )}
      {nodes.some(({ note }) => note.isDailyNote) && (
        <li className="flex items-center gap-[5px]">
          <span aria-hidden="true" className="size-[8px] rounded-full border-2 border-subtle" />
          데일리 노트
        </li>
      )}
    </ul>
  );
}

/** What a finger has chosen, with the way to open it. */
function Chosen({ node }: { node: GraphNode }): ReactElement {
  const { note } = node;
  const project = useProjectOf()(note.projectId);
  return (
    <div className="absolute inset-x-[8px] bottom-[8px] flex items-center gap-[12px] rounded-lg border bg-surface py-[8px] pr-[8px] pl-[14px] shadow-popover">
      <div className="min-w-0 flex-1 text-[13px]">
        <p className="line-clamp-2 break-keep wrap-anywhere">{noteName(note.title, note.isDailyNote)}</p>
        <p className="flex min-w-0 items-center gap-[8px] text-[12px] text-muted">
          <span className="shrink-0">이어진 노트 {neighborsOf(node).size}개</span>
          {project && <ProjectName project={project} />}
        </p>
      </div>
      <Link to="/notes/$noteId" params={{ noteId: note._id }} className={`${BUTTON} flex items-center`}>
        열기
      </Link>
    </div>
  );
}
