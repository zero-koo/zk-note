import { describe, expect, it } from "vitest";
import type { Id } from "../../../../../convex/_generated/dataModel.js";
import type { GraphNote } from "../../../../../convex/noteGraph.ts";
import { APART, layoutNotes } from "../layout.ts";
import { growthAt, labelOf, labelsAt, radiusOf } from "../looks.ts";
import { graphAround, type NoteGraph, noteGraph } from "../note-graph.ts";

const note = (id: string, links: string[] = [], more: Partial<GraphNote> = {}): GraphNote => ({
  ...{ _id: id as Id<"notes">, title: id, isDailyNote: false, tags: [], links: links as Id<"notes">[] },
  ...more,
});
const ids = ({ nodes }: NoteGraph) => nodes.map((node) => node.note._id);

describe("noteGraph", () => {
  const notes = [
    note("이사", ["짐", "계약"], { tags: ["집"], projectId: "p1" as Id<"projects"> }),
    note("짐", ["이사"], { tags: ["집/짐"] }),
    note("계약", [], { projectId: "p1" as Id<"projects"> }),
    note("혼자"),
    note("2026-12-25", ["혼자"], { isDailyNote: true }),
  ];

  it("ties two once however they link, and leaves out days and what is tied to nothing until asked", () => {
    const graph = noteGraph(notes, {});
    expect(ids(graph)).toEqual(["이사", "짐", "계약"]);
    expect(graph.ties).toEqual([
      ["이사", "짐"],
      ["이사", "계약"],
    ]);
    expect(graph.alone).toBe(1);
    expect(ids(noteGraph(notes, { alone: true }))).toEqual(["이사", "짐", "계약", "혼자"]);
    const withDays = noteGraph(notes, { daily: true });
    expect(ids(withDays)).toHaveLength(5);
    expect(withDays.alone).toBe(0);
  });

  it("says which way each link goes", () => {
    const [moving, packing, contract] = noteGraph(notes, {}).nodes;
    expect([moving.to, moving.from]).toEqual([["짐", "계약"], ["짐"]]);
    expect([packing.to, packing.from]).toEqual([["이사"], ["이사"]]);
    expect([contract.to, contract.from]).toEqual([[], ["이사"]]);
  });

  it("narrows to a 태그 and those under it, and to a 프로젝트 or none", () => {
    expect(ids(noteGraph(notes, { tag: "집" }))).toEqual(["이사", "짐"]);
    expect(ids(noteGraph(notes, { project: "p1" as Id<"projects"> }))).toEqual(["이사", "계약"]);
    const none = noteGraph(notes, { project: "none" });
    expect([ids(none), none.alone]).toEqual([[], 2]);
  });
});

describe("graphAround", () => {
  const notes = [
    note("가운데", ["앞"]),
    note("앞", ["뒤", "먼 것"]),
    note("뒤", ["가운데"], { isDailyNote: true }),
    note("먼 것"),
  ];

  it("has what the 노트 links to, what links to it, and the ties among them", () => {
    const graph = graphAround(notes, "가운데" as Id<"notes">)!;
    expect(ids(graph)).toEqual(["가운데", "앞", "뒤"]);
    expect(graph.ties).toHaveLength(3);
  });

  it("is the 노트 alone when nothing is tied to it, and null for one that is not there", () => {
    expect(ids(graphAround([note("혼자")], "혼자" as Id<"notes">)!)).toEqual(["혼자"]);
    expect(graphAround(notes, "지운 것" as Id<"notes">)).toBeNull();
  });
});

describe("layoutNotes", () => {
  /** `groups` rings of ten, each tied within itself alone. */
  const rings = (groups: number) => {
    const all = Array.from({ length: groups * 10 }, (_, i) => `n${i}`);
    return { all, ties: all.map((id, i) => [id, all[i - (i % 10) + ((i + 1) % 10)]] as const) };
  };
  const gap = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

  it("puts 1,000 노트 where none is over another, inside the size it gives", async () => {
    const { all, ties } = rings(100);
    const { width, height, places } = (await layoutNotes(all, ties))!;
    const spots = [...places.values()];
    expect(spots).toHaveLength(1000);
    let nearest = Number.POSITIVE_INFINITY;
    for (const [i, a] of spots.entries()) {
      for (const b of spots.slice(i + 1)) {
        nearest = Math.min(nearest, gap(a, b));
      }
    }
    expect(nearest).toBeGreaterThan(2 * radiusOf(Number.POSITIVE_INFINITY));
    expect(spots.every(({ x, y }) => x > 0 && y > 0 && x < width && y < height)).toBe(true);
  });

  it("puts what is tied nearer than what is not", async () => {
    const { all, ties } = rings(6);
    const { places } = (await layoutNotes(all, ties))!;
    const mean = (pairs: (readonly [string, string])[]) =>
      pairs.reduce((sum, [a, b]) => sum + gap(places.get(a)!, places.get(b)!), 0) / pairs.length;
    const apart = all.slice(0, 50).map((id, i) => [id, all[i + 10]] as const);
    expect(mean([...ties]) * 2).toBeLessThan(mean(apart));
  });

  it("comes out the same each time, and stays about where it was when one more comes", async () => {
    const { all, ties } = rings(3);
    const first = (await layoutNotes(all, ties))!;
    expect(await layoutNotes(all, ties)).toEqual(first);
    const next = (await layoutNotes([...all, "new"], [...ties, ["new", "n0"]], { before: first }))!;
    // All may have moved together, as the size begins at the leftmost.
    const [dx, dy] = [
      next.places.get("n15")!.x - first.places.get("n15")!.x,
      next.places.get("n15")!.y - first.places.get("n15")!.y,
    ];
    for (const id of all) {
      const { x, y } = first.places.get(id)!;
      expect(gap({ x: x + dx, y: y + dy }, next.places.get(id)!)).toBeLessThan(60);
    }
    expect(gap(next.places.get("new")!, next.places.get("n0")!)).toBeLessThan(100);
  });

  it("stops when it is no longer wanted", async () => {
    const { all, ties } = rings(100);
    const gone = new AbortController();
    const laying = layoutNotes(all, ties, { signal: gone.signal });
    gone.abort();
    expect(await laying).toBeNull();
  });
});

describe("labelsAt", () => {
  const dots = Array.from({ length: 100 }, (_, i) => ({
    ...{ id: `n${i}`, title: `노트 ${i}`, radius: 5 },
    ...{ x: (i % 10) * 30, y: Math.floor(i / 10) * 30 },
  }));

  it("names more as there is more room, those first in line at any zoom, none over another", () => {
    const [far, near] = [labelsAt(dots, 0.5), labelsAt(dots, 2)];
    expect(far.length).toBeGreaterThan(0);
    expect(far.length).toBeLessThan(near.length);
    expect(near).toHaveLength(100);
    expect(far[0].id).toBe("n0");
    for (const [i, a] of far.entries()) {
      for (const b of far.slice(i + 1)) {
        const isBeside = Math.abs(a.x - b.x) * 0.5 >= (labelOf(a.text).width + labelOf(b.text).width) / 2;
        expect(isBeside || Math.abs(a.y - b.y) * 0.5 >= 16).toBe(true);
      }
    }
  });

  it("cuts a long name", () => {
    expect(labelOf("짧은 이름").text).toBe("짧은 이름");
    const { text, width } = labelOf("아주 길고 길어서 다 적으면 옆의 것을 덮는 이름");
    expect(text).toMatch(/^아주 길고.*…$/u);
    expect(width).toBeLessThan(180);
  });
});

it("draws one with more ties larger, and all larger from afar, but never into each other", () => {
  expect(radiusOf(9)).toBeGreaterThan(radiusOf(1));
  expect(growthAt(1)).toBe(1);
  expect(radiusOf(1, growthAt(0.2))).toBeGreaterThan(radiusOf(1) * 1.5);
  expect(radiusOf(500, growthAt(0.1)) * 2).toBeLessThan(APART);
});
