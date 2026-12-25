/**
 * The 노트 그래프 (zk-note#144, DESIGN.md 「노트 그래프」): the 노트 and their
 * links, or those tied to one 노트 alone, drawn or as a list of the same ties.
 */
import { lazy, Suspense, useMemo, type ReactElement, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { GRAPH_NOTE_LIMIT } from "../../../../convex/limits";
import type { GraphNote } from "../../../../convex/noteGraph";
import { useQuery } from "~/lib/query-cache";
import { useOutbox } from "../../drafts/DraftsProvider";
import { useNewIds } from "../../drafts/new-ids";
import { Icon } from "../../layout/icons";
import { Loading, Spinner } from "../../layout/loading";
import { BACK_LINK, FOCUS_RING, SEGMENTS, segmentLook, WHOLE_SCREEN } from "../../layout/ui";
import { GRAPH_ROOM } from "../../projects/graph/shape";
import { ProjectIcon } from "../../projects/ProjectIcon";
import { useProjectOf } from "../../projects/use-project-of";
import { tagRows } from "../../tags/tag-rows";
import { FilterChip } from "../../tasks/list-controls";
import { noteName } from "../note-name";
import { NoteGraphList } from "./NoteGraphList";
import { graphAround, noteGraph, type NoteGraph } from "./note-graph";
import type { GraphSearch } from "./search";

/** Apart from the app's first load: it brings what lays out and moves a 그래프. */
const NoteGraphCanvas = lazy(() => import("./NoteGraphCanvas").catch(() => ({ default: CanvasMissing })));

const PAGE_OF_ROWS = "mx-auto max-w-[calc(var(--editor-measure)+96px)] px-[48px] pb-[120px] mobile:pb-[40px]";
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
  const { idOf } = useNewIds();
  const navigate = useNavigate();
  const { whole = false, tagged: tag, daily = false, alone = false, view = "graph" } = search;
  const center = search.note === undefined ? undefined : idOf(search.note as Id<"notes">);
  const project = search.project as Id<"projects"> | "none" | undefined;
  const isAround = center !== undefined && !whole;
  const change = (next: GraphSearch) => void navigate({ to: "/notes/graph", search: { ...search, ...next }, replace: true });

  const graph = useMemo(() => {
    if (notes === undefined) return undefined;
    return isAround ? graphAround(notes, center) : noteGraph(notes, { tag, project, daily, alone });
  }, [notes, isAround, center, tag, project, daily, alone]);
  const centerNote = notes?.find(({ _id }) => _id === center);
  // What was looked at stays where it was for each of these.
  const place = isAround ? center : JSON.stringify([tag, project, daily, alone]);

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
            {cut && ` · 최근에 고친 ${count(GRAPH_NOTE_LIMIT)}개 가운데`}
          </p>
          <Switch
            label="보기"
            options={[
              { key: "graph", name: "그래프" },
              { key: "list", name: "목록" },
            ]}
            chosen={view}
            onChoose={(key) => change({ view: key === "list" ? "list" : undefined })}
          />
        </div>
      </header>
      <div className="mb-[16px] flex shrink-0 flex-wrap items-center gap-[8px]">
        {center !== undefined && (
          <Switch
            label="범위"
            options={[
              { key: "around", name: "이 노트 둘레" },
              { key: "whole", name: "전체" },
            ]}
            chosen={isAround ? "around" : "whole"}
            onChoose={(key) => change({ whole: key === "whole" ? true : undefined })}
          />
        )}
        {!isAround && (
          <>
            <TagChip notes={notes ?? []} value={tag} onChange={(tagged) => change({ tagged })} />
            <ProjectChip notes={notes ?? []} value={project} onChange={(project) => change({ project })} />
            <Toggle isOn={daily} onToggle={() => change({ daily: daily ? undefined : true })}>
              데일리 노트
            </Toggle>
            <Toggle isOn={alone} onToggle={() => change({ alone: alone ? undefined : true })}>
              이어지지 않은 노트{graph ? ` ${count(graph.alone)}` : ""}
            </Toggle>
          </>
        )}
      </div>
      {graph === undefined ? (
        <Loading>
          <GraphShape />
        </Loading>
      ) : graph === null ? (
        <p className="text-[14px] text-muted">이 노트는 그래프에 없습니다. 휴지통에 있거나 지워진 노트입니다.</p>
      ) : graph.nodes.length === 0 ? (
        <p className="text-[14px] break-keep text-muted">
          {tag === undefined && project === undefined
            ? "아직 링크로 이어진 노트가 없습니다. 노트 본문에 [[ 를 적어 다른 노트를 이으면 여기에 그려집니다."
            : "조건에 맞는 노트 가운데 서로 이어진 것이 없습니다."}
        </p>
      ) : view === "list" ? (
        <NoteGraphList graph={graph} />
      ) : (
        <div className={GRAPH_ROOM}>
          <div className={ROOM}>
            <Suspense fallback={<Spinner size={20} className="flex-1" />}>
              <NoteGraphCanvas key={place} place={place} graph={graph} center={center} />
            </Suspense>
          </div>
        </div>
      )}
    </main>
  );
}

const count = (n: number) => n.toLocaleString("ko");
const linksIn = ({ nodes }: NoteGraph) => nodes.reduce((sum, { to }) => sum + to.length, 0);

function Switch<K extends string>({
  label,
  options,
  chosen,
  onChoose,
}: {
  label: string;
  options: readonly { key: K; name: string }[];
  chosen: K;
  onChoose: (key: K) => void;
}): ReactElement {
  return (
    <div role="group" aria-label={label} className={`shrink-0 ${SEGMENTS}`}>
      {options.map(({ key, name }) => (
        <button
          key={key}
          type="button"
          aria-pressed={chosen === key}
          onClick={() => onChoose(key)}
          className={segmentLook(chosen === key)}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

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
  value: Id<"projects"> | "none" | undefined;
  onChange: (project: string | undefined) => void;
}): ReactElement {
  const projectOf = useProjectOf();
  const held = [...new Set(notes.flatMap(({ projectId }) => projectId ?? []))].flatMap((id) => projectOf(id) ?? []);
  return (
    <FilterChip<string>
      icon="layers"
      name="프로젝트"
      value={value}
      options={[
        { value: "none", label: "프로젝트 없음" },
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

/** The file did not come: there is no network, or a new version took it away. */
const CanvasMissing = (): ReactElement => (
  <p className="p-[16px] text-[14px] text-muted">
    그래프를 불러오지 못했습니다. 앱을 새로 고치면 다시 불러옵니다. 「목록」에서는 같은 연결을 볼 수 있습니다.
  </p>
);
