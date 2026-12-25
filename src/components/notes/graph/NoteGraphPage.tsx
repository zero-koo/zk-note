/**
 * The 노트 그래프 (zk-note#144, DESIGN.md 「노트 그래프」): the 노트 and their
 * links, or those tied to one 노트 alone, drawn or as a list of the same ties.
 */

import { Link, useNavigate } from "@tanstack/react-router";
import { lazy, type ReactElement, type ReactNode, Suspense, useMemo } from "react";
import { useQuery } from "~/lib/query-cache.tsx";
import { api } from "../../../../convex/_generated/api.js";
import type { Id } from "../../../../convex/_generated/dataModel.js";
import { GRAPH_NOTE_LIMIT } from "../../../../convex/limits.ts";
import type { GraphNote } from "../../../../convex/noteGraph.ts";
import { useOutbox } from "../../drafts/drafts-context.ts";
import { useNewIds } from "../../drafts/new-ids.ts";
import { Icon } from "../../layout/icons.tsx";
import { Bar, barWidth, Loading, Spinner } from "../../layout/loading.tsx";
import { SegmentSwitch } from "../../layout/SegmentSwitch.tsx";
import { BACK_LINK, FOCUS_RING, PAGE_OF_ROWS, WHOLE_SCREEN } from "../../layout/ui.ts";
import { GRAPH_ROOM } from "../../projects/graph/shape.tsx";
import { ProjectIcon } from "../../projects/ProjectIcon.tsx";
import { useProjectOf } from "../../projects/use-project-of.ts";
import { tagRows } from "../../tags/tag-rows.ts";
import { FilterChip } from "../../tasks/list-controls.tsx";
import { eachPlace } from "../../ui/each-place.tsx";
import { noteName } from "../note-name.ts";
import { NoteGraphList } from "./NoteGraphList.tsx";
import { graphAround, type NoteGraph, noteGraph } from "./note-graph.ts";
import type { GraphSearch } from "./search.ts";

/** Apart from the app's first load: it brings what lays out and moves a 그래프. */
const NoteGraphCanvas = lazy(() => import("./NoteGraphCanvas.tsx").catch(() => ({ default: CanvasMissing })));

const ROOM = "flex min-w-0 flex-1 flex-col overflow-clip rounded-xl border bg-canvas";

/** Every 노트 there is, with the 태그 written here and not sent yet. */
function useGraphNotes(): { notes: readonly GraphNote[] | undefined; cut: boolean } {
  const graph = useQuery(api.noteGraph.get, {});
  const unsent = useOutbox((outbox) => outbox.tags());
  const notes = useMemo(
    () =>
      unsent.size === 0
        ? graph?.notes
        : graph?.notes.map((note) => ({ ...note, tags: [...(unsent.get(note._id)?.tags ?? note.tags)] })),
    [graph, unsent],
  );
  return { notes, cut: graph?.cut ?? false };
}

export function NoteGraphPage({ search }: { search: GraphSearch }): ReactElement {
  const { notes, cut } = useGraphNotes();
  const { idOf, keyOf } = useNewIds();
  const navigate = useNavigate();
  const { whole = false, tagged: tag, project, daily = false, alone = false, view = "graph" } = search;
  const center = search.note === undefined ? undefined : idOf(search.note);
  const isAround = center !== undefined && !whole;
  const change = (next: GraphSearch) => void navigate({ to: "/notes/graph", search: { ...search, ...next }, replace: true });

  const graph = useMemo(() => {
    if (notes === undefined) {
      return;
    }
    return isAround ? graphAround(notes, center) : noteGraph(notes, { tag, project, daily, alone });
  }, [notes, isAround, center, tag, project, daily, alone]);
  const centerNote = notes?.find(({ _id }) => _id === center);
  const isInDaysAlone =
    notes !== undefined &&
    graph?.nodes.length === 0 &&
    !daily &&
    noteGraph(notes, { tag, project, daily: true }).nodes.length > 0;
  // What was looked at stays where it was for each of these.
  const place = isAround ? keyOf(center) : JSON.stringify([tag, project, daily, alone]);

  let whyEmpty = "조건에 맞는 노트 가운데 서로 이어진 것이 없습니다.";
  if (isInDaysAlone) {
    whyEmpty = "데일리 노트와 이어진 것만 있습니다. 위의 「데일리 노트」를 누르면 보입니다.";
  } else if (tag === undefined && project === undefined) {
    whyEmpty = "아직 링크로 이어진 노트가 없습니다. 노트 본문에 [[ 를 적어 다른 노트를 이으면 여기에 그려집니다.";
  }
  let shown: ReactElement;
  if (graph === undefined) {
    shown = <Loading>{view === "list" ? <ListShape /> : <GraphShape />}</Loading>;
  } else if (graph === null) {
    shown = (
      <p className="text-[14px] text-muted">
        이 노트는 노트 그래프에 없습니다.{" "}
        {cut
          ? `최근에 고친 ${count(GRAPH_NOTE_LIMIT)}개에 들지 않거나, 휴지통에 있거나 지워진 노트입니다.`
          : "휴지통에 있거나 지워진 노트입니다."}
      </p>
    );
  } else if (graph.nodes.length === 0) {
    shown = <p className="text-[14px] break-keep text-muted">{whyEmpty}</p>;
  } else if (view === "list") {
    shown = <NoteGraphList graph={graph} />;
  } else {
    shown = (
      <div className={GRAPH_ROOM}>
        <div className={ROOM}>
          <Suspense fallback={<Spinner size={20} className="flex-1" />}>
            <NoteGraphCanvas key={place} place={place} graph={graph} center={center} />
          </Suspense>
        </div>
      </div>
    );
  }

  return (
    <main className={`pt-[32px] mobile:px-[20px] mobile:pt-[16px] ${view === "list" ? PAGE_OF_ROWS : WHOLE_SCREEN}`}>
      {centerNote ? (
        <Link
          to="/notes/$noteId"
          params={{ noteId: centerNote._id }}
          className={`${BACK_LINK} mb-[16px] max-w-full shrink-0 self-start`}
        >
          <Icon name="chevronLeft" size={14} />
          <span className="truncate">{noteName(centerNote.title, centerNote.isDailyNote)}</span>
        </Link>
      ) : (
        <Link to="/notes" className={`${BACK_LINK} mb-[16px] shrink-0 self-start`}>
          <Icon name="chevronLeft" size={14} />
          노트
        </Link>
      )}
      <header className="mb-[16px] shrink-0">
        <h1 className="text-[32px] leading-[1.25] font-bold tracking-[-0.025em] mobile:text-[26px]">노트 그래프</h1>
        <div className="mt-[6px] flex items-center justify-between gap-[12px]">
          <p className="text-[13px] leading-[16px] break-keep text-muted">
            {graph && `노트 ${count(graph.nodes.length)}개 · 링크 ${count(linksIn(graph))}개`}
            {cut ? ` · 최근에 고친 ${count(GRAPH_NOTE_LIMIT)}개 가운데` : null}
          </p>
          <SegmentSwitch
            label="보기"
            options={[
              { key: "graph", label: "그래프" },
              { key: "list", label: "목록" },
            ]}
            chosen={view}
            onChoose={(key) => change({ view: key === "list" ? "list" : undefined })}
          />
        </div>
      </header>
      <div className="mb-[16px] flex shrink-0 flex-wrap items-center gap-[8px]">
        {center !== undefined && (
          <SegmentSwitch
            label="범위"
            options={[
              { key: "around", label: "이 노트 둘레" },
              { key: "whole", label: "전체" },
            ]}
            chosen={isAround ? "around" : "whole"}
            onChoose={(key) => change({ whole: key === "whole" ? true : undefined })}
          />
        )}
        {!isAround && (
          <>
            <TagChip notes={notes ?? []} value={tag} onChange={(tagged) => change({ tagged })} />
            <ProjectChip notes={notes ?? []} value={project} onChange={(chosen) => change({ project: chosen })} />
            <Toggle isOn={daily} onToggle={() => change({ daily: daily ? undefined : true })}>
              데일리 노트
            </Toggle>
            <Toggle isOn={alone} onToggle={() => change({ alone: alone ? undefined : true })}>
              이어지지 않은 노트{graph ? ` ${count(graph.alone)}` : ""}
            </Toggle>
          </>
        )}
      </div>
      {shown}
    </main>
  );
}

const count = (n: number) => n.toLocaleString("ko");
const linksIn = ({ nodes }: NoteGraph) => nodes.reduce((sum, { to }) => sum + to.length, 0);

function Toggle({ isOn, onToggle, children }: { isOn: boolean; onToggle: () => void; children: ReactNode }): ReactElement {
  return (
    <button
      type="button"
      aria-pressed={isOn}
      onClick={onToggle}
      className={`h-[30px] rounded-md px-[10px] text-[13px] tabular-nums hover:bg-hover hover:text-foreground pointer-coarse:h-[44px] ${FOCUS_RING} ${isOn ? "bg-selected text-foreground" : "text-muted"}`}
    >
      {children}
    </button>
  );
}

function TagChip({
  notes,
  value,
  onChange,
}: {
  notes: readonly GraphNote[];
  value: string | undefined;
  onChange: (tag: string | undefined) => void;
}): ReactElement {
  const tags = useMemo(() => tagRows(notes).map(({ tag }) => tag), [notes]);
  // One no 노트 has any more still says why there is nothing here.
  const offered = value === undefined || tags.includes(value) ? tags : [value, ...tags];
  return (
    <FilterChip
      icon="tag"
      name="태그"
      value={value}
      options={offered.map((tag) => ({ value: tag, label: `#${tag}` }))}
      onChange={onChange}
    />
  );
}

function ProjectChip({
  notes,
  value,
  onChange,
}: {
  notes: readonly GraphNote[];
  value: GraphSearch["project"];
  onChange: (project: GraphSearch["project"]) => void;
}): ReactElement {
  const projectOf = useProjectOf();
  const held = [...new Set(notes.flatMap(({ projectId }) => projectId ?? []))].flatMap((id) => projectOf(id) ?? []);
  // One no 노트 is in any more can still be seen and taken off.
  const isHeld = value === undefined || value === "none" || held.some(({ _id }) => _id === value);
  const chosen = isHeld ? undefined : projectOf(value);
  return (
    <FilterChip<Id<"projects"> | "none">
      icon="layers"
      name="프로젝트"
      value={value}
      options={[
        { value: "none", label: "프로젝트 없음" },
        ...(isHeld ? [] : [{ value, label: chosen?.name ?? "없는 프로젝트", icon: <ProjectIcon color={chosen?.color} /> }]),
        ...held
          .sort((a, b) => a.name.localeCompare(b.name))
          .map(({ _id, name, color }) => ({ value: _id, label: name, icon: <ProjectIcon color={color} /> })),
      ]}
      onChange={onChange}
    />
  );
}

function GraphShape(): ReactElement {
  return (
    <div className={GRAPH_ROOM}>
      <div className={ROOM} />
    </div>
  );
}

function ListShape(): ReactElement {
  return (
    <div>
      {eachPlace({ length: 8 }, (_, i) => (
        <div className="pb-[8px]">
          <div className="flex h-[32px] items-center gap-[8px] pointer-coarse:h-[44px]">
            <Bar className="size-[16px]" />
            <Bar className={barWidth(i)} />
          </div>
          <div className="flex h-[20px] items-center pl-[24px]">
            <Bar className={barWidth(i + 3)} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** The file did not come: there is no network, or a new version took it away. */
const CanvasMissing = (): ReactElement => (
  <p className="p-[16px] text-[14px] text-muted">
    그래프를 불러오지 못했습니다. 앱을 새로 고치면 다시 불러옵니다. 「목록」에서는 같은 연결을 볼 수 있습니다.
  </p>
);
