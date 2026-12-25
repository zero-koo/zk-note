/**
 * Where each 태스크 of the 그래프 stands: in columns from left to right, a
 * 선행 작업 before what waits on it, none over another (ADR-0039). Where 태스크
 * wait on each other, one of the lines runs back.
 */

import { graphlib, layout } from "@dagrejs/dagre";
import { known } from "~/lib/known.ts";
import type { Id } from "../../../../convex/_generated/dataModel.js";
import { NODE_HEIGHT, NODE_WIDTH } from "./shape.tsx";
import type { GraphEdge } from "./task-graph.ts";

type TaskId = Id<"tasks">;

export interface Point {
  x: number;
  y: number;
}

export interface GraphLayout {
  width: number;
  height: number;
  /** The top left corner of each. */
  places: ReadonlyMap<TaskId, Point>;
  /** In the order of the lines given. */
  paths: string[];
  /** In reading order: column by column, each from the top. */
  columns: TaskId[][];
}

export function layoutGraph(ids: readonly TaskId[], edges: readonly GraphEdge[]): GraphLayout {
  const graph = new graphlib.Graph();
  graph.setGraph({ rankdir: "LR", ranksep: 56, nodesep: 16, edgesep: 12 });
  for (const id of ids) {
    graph.setNode(id, { width: NODE_WIDTH, height: NODE_HEIGHT });
  }
  for (const { from, to } of edges) {
    graph.setEdge(from, to, {});
  }
  layout(graph);

  const places = new Map<TaskId, Point>();
  const columnAt = new Map<number, TaskId[]>();
  for (const id of ids) {
    const { x, y } = graph.node(id);
    places.set(id, { x: x - NODE_WIDTH / 2, y: y - NODE_HEIGHT / 2 });
    const at = Math.round(x);
    columnAt.set(at, [...(columnAt.get(at) ?? []), id]);
  }
  const placeOf = (id: TaskId) => known(places.get(id), "the place of a 태스크");
  const isColumn = (x: number) => columnAt.has(Math.round(x));
  const { width = 0, height = 0 } = graph.graph();
  return {
    width,
    height,
    places,
    paths: edges.map(({ from, to }) => pathOf(placeOf(from), placeOf(to), graph.edge(from, to).points, isColumn)),
    columns: [...columnAt].sort(([a], [b]) => a - b).map(([, column]) => column.sort((a, b) => placeOf(a).y - placeOf(b).y)),
  };
}

/**
 * From the right side of one to the left side of the other. It bends only
 * between columns, and goes straight through those it passes, where `points`
 * has room kept for it between the 태스크.
 */
function pathOf(from: Point, to: Point, points: readonly Point[], isColumn: (x: number) => boolean): string {
  const start = { x: from.x + NODE_WIDTH, y: from.y + NODE_HEIGHT / 2 };
  const end = { x: to.x, y: to.y + NODE_HEIGHT / 2 };
  if (end.x < start.x) {
    return `M${at(start)}${bend(start, end, 80)}`;
  }
  let path = `M${at(start)}`;
  let last = start;
  for (const { x, y } of points.slice(1, -1)) {
    if (!isColumn(x)) {
      continue;
    }
    const enter = { x: x - NODE_WIDTH / 2, y };
    const leave = { x: x + NODE_WIDTH / 2, y };
    path += `${bend(last, enter)}L${at(leave)}`;
    last = leave;
  }
  return path + bend(last, end);
}

const bend = (a: Point, b: Point, pull = (b.x - a.x) / 2) =>
  `C${at({ x: a.x + pull, y: a.y })} ${at({ x: b.x - pull, y: b.y })} ${at(b)}`;

const at = ({ x, y }: Point) => `${Math.round(x)},${Math.round(y)}`;
