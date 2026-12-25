/** Which 노트 the 노트 그래프 shows and what ties them (ADR-0047). Pure functions only. */
import type { Id } from "../../../../convex/_generated/dataModel.js";
import type { GraphNote } from "../../../../convex/noteGraph.ts";
import { isWithin } from "../../../../convex/tagText.ts";

type NoteId = Id<"notes">;

export interface GraphFilters {
  /** Those with this 태그 or one under it. */
  tag?: string;
  project?: Id<"projects"> | "none";
  /** 데일리 노트 too. */
  daily?: boolean;
  /** Those nothing shown is tied to, too. */
  alone?: boolean;
}

export interface GraphNode {
  note: GraphNote;
  /** The 노트 shown that it links to, and those that link to it. */
  to: NoteId[];
  from: NoteId[];
}

export interface NoteGraph {
  nodes: GraphNode[];
  /** Each two that are tied, once, whichever links to the other. */
  ties: [NoteId, NoteId][];
  /** How many fit the filters and are tied to nothing shown. */
  alone: number;
}

const fits = ({ tags, projectId, isDailyNote }: GraphNote, { tag, project, daily }: GraphFilters): boolean =>
  (daily || !isDailyNote) &&
  (tag === undefined || tags.some((had) => isWithin(had, tag))) &&
  (project === undefined || (projectId ?? "none") === project);

export function noteGraph(notes: readonly GraphNote[], filters: GraphFilters): NoteGraph {
  const all = tied(notes.filter((note) => fits(note, filters)));
  const nodes = all.nodes.filter(({ to, from }) => to.length + from.length > 0);
  return { ...all, nodes: filters.alone ? all.nodes : nodes, alone: all.nodes.length - nodes.length };
}

/** `center` and what is tied to it, with the ties among them. Null when `notes` lacks it. */
export function graphAround(notes: readonly GraphNote[], center: NoteId): NoteGraph | null {
  const links = notes.find(({ _id }) => _id === center)?.links;
  if (links === undefined) {
    return null;
  }
  const near = new Set([center, ...links]);
  return { ...tied(notes.filter((note) => near.has(note._id) || note.links.includes(center))), alone: 0 };
}

function tied(notes: readonly GraphNote[]): Pick<NoteGraph, "nodes" | "ties"> {
  const nodes = new Map(notes.map((note): [NoteId, GraphNode] => [note._id, { note, to: [], from: [] }]));
  const ties: [NoteId, NoteId][] = [];
  for (const node of nodes.values()) {
    const { _id: id, links } = node.note;
    for (const other of links) {
      const target = nodes.get(other);
      if (target === undefined) {
        continue;
      }
      // What `other` links to is in `from` here already when it came first.
      if (!node.from.includes(other)) {
        ties.push([id, other]);
      }
      node.to.push(other);
      target.from.push(id);
    }
  }
  return { nodes: [...nodes.values()], ties };
}

/** Everything `node` is tied to, each once. */
export const neighborsOf = ({ to, from }: GraphNode): Set<NoteId> => new Set([...to, ...from]);
