import { describe, expect, it } from "vitest";
import type { Id } from "../../../../../convex/_generated/dataModel.js";
import type { Status } from "../../../../../convex/taskStatus.ts";
import { layoutGraph } from "../layout.ts";
import { NODE_HEIGHT, NODE_WIDTH } from "../shape.tsx";
import { type FindOutsider, lineOf, neighborsOf, taskGraph } from "../task-graph.ts";

const id = (name: string) => name as Id<"tasks">;
const row = (name: string, status: Status, blockedBy: string[] = [], blocked = false) => ({
  task: { _id: id(name), status, blockedBy: blockedBy.map(id) },
  blocked,
});
const none: FindOutsider = () => "gone";
const seen = (graph: ReturnType<typeof taskGraph<ReturnType<typeof row>>>) => ({
  nodes: graph.nodes.map((node) => `${node.id}${node.blocked ? "!" : ""}`),
  edges: graph.edges.map(({ from, to }) => `${from}>${to}`),
  apart: graph.apart.map(({ task }) => task._id),
  hidden: graph.hidden,
});

describe("taskGraph", () => {
  const rows = [
    row("oldest", "done"),
    row("old", "done", ["oldest"]),
    row("a", "todo", ["old"]),
    row("b", "todo", ["a"]),
    row("alone", "todo"),
    row("over", "done"),
  ];

  it("shows the open and the closed right before or after them, and lists those with no tie apart", () => {
    expect(seen(taskGraph(rows, none, false))).toEqual({
      nodes: ["old", "a", "b!"],
      edges: ["old>a", "a>b"],
      apart: ["alone"],
      hidden: 2,
    });
  });

  it("shows every closed one when asked", () => {
    expect(seen(taskGraph(rows, none, true))).toEqual({
      nodes: ["oldest", "old", "a", "b!"],
      edges: ["oldest>old", "old>a", "a>b"],
      apart: ["alone", "over"],
      hidden: 0,
    });
  });

  it("takes in a 선행 작업 from elsewhere, and leaves out one that is gone", () => {
    const find: FindOutsider = (at) => (at === "away" ? { title: "다른 곳", status: "in_progress", task: null } : "gone");
    expect(seen(taskGraph([row("a", "todo", ["away"]), row("b", "todo", ["trashed"], true)], find, false))).toEqual({
      nodes: ["a!", "away"],
      edges: ["away>a"],
      apart: ["b"],
      hidden: 0,
    });
  });

  it("tells that a 선행 작업 from elsewhere is itself 막힘", () => {
    const find: FindOutsider = (at) => ({
      title: at,
      status: "todo",
      task: { blockedBy: at === "away" ? [id("further")] : [] },
    });
    expect(seen(taskGraph([row("a", "todo", ["away"])], find, false)).nodes).toEqual(["a!", "away!"]);
  });

  it("goes by the server's word for 막힘 while a 선행 작업 is unknown", () => {
    const { apart } = taskGraph([row("a", "todo", ["unknown"], true)], () => undefined, false);
    expect(apart).toMatchObject([{ blocked: true }]);
  });

  it("takes 태스크 that wait on each other or on themselves", () => {
    const circle = taskGraph([row("a", "todo", ["c", "a"]), row("b", "todo", ["a"]), row("c", "todo", ["b"])], none, false);
    expect(seen(circle).edges).toEqual(["c>a", "a>b", "b>c"]);
    expect([...lineOf(id("a"), neighborsOf(circle.edges))].sort()).toEqual(["a", "b", "c"]);
    expect(layoutGraph([id("a"), id("b"), id("c")], circle.edges).places.size).toBe(3);
  });
});

it("follows a line before and after, but not back up to what only shares an end", () => {
  const { edges } = taskGraph(
    [row("a", "todo"), row("other", "todo"), row("b", "todo", ["a"]), row("c", "todo", ["b", "other"])],
    none,
    false,
  );
  expect([...lineOf(id("b"), neighborsOf(edges))].sort()).toEqual(["a", "b", "c"]);
});

it("lays 200 태스크 out from left to right with none over another", () => {
  const ids = Array.from({ length: 200 }, (_, i) => id(`t${i}`));
  const edges = ids.flatMap((to, i) =>
    [i - 1 - ((i * 7) % 11), i - 3 - ((i * 5) % 17)].flatMap((from) =>
      from >= 0 && i % 6 !== 0 ? { from: ids[from], to } : [],
    ),
  );
  const { places, paths, columns } = layoutGraph(ids, edges);
  expect(paths).toHaveLength(edges.length);
  expect(columns.flat()).toHaveLength(200);
  for (const { from, to } of edges) {
    expect(places.get(from)!.x + NODE_WIDTH).toBeLessThan(places.get(to)!.x);
  }
  const all = [...places.values()];
  const over = all.filter((a, i) =>
    all.slice(0, i).some((b) => Math.abs(a.x - b.x) < NODE_WIDTH && Math.abs(a.y - b.y) < NODE_HEIGHT),
  );
  expect(over).toEqual([]);

  // The straight part of a line is where it passes a column.
  const passes = paths.flatMap((path) =>
    [...path.matchAll(/(?<from>\d+),(?<y>\d+)L(?<to>\d+),/gu)].map(([, from, y, to]) => ({
      x: (Number(from) + Number(to)) / 2,
      y: Number(y),
    })),
  );
  expect(passes.length).toBeGreaterThan(100);
  const through = passes.filter(({ x, y }) =>
    all.some((place) => x > place.x && x < place.x + NODE_WIDTH && y > place.y && y < place.y + NODE_HEIGHT),
  );
  expect(through).toEqual([]);
});
