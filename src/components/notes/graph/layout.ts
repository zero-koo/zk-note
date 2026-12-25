/**
 * Where each 노트 of the 노트 그래프 stands: what is tied is drawn together
 * and all else pushed apart, so that what belongs together lies together
 * (ADR-0047). The same 노트 and ties always come out the same.
 */
import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY } from "d3-force";
import type { Point } from "../../projects/graph/layout.ts";

/** How far apart two are kept, middle to middle: a little under it at the least. */
export const APART = 28;
const TICKS = 300;
/** Around what was laid out before, a change needs only to settle. */
const SETTLE_TICKS = 60;
const SETTLE_ALPHA = 0.2;
/** How much of a frame the work takes before it lets the app go on. */
const SLICE_MS = 8;
const MARGIN = 40;

export interface NoteLayout {
  width: number;
  height: number;
  /** The middle of each. */
  places: ReadonlyMap<string, Point>;
}

/**
 * @param before  Where they stood until now: those stay about there.
 * @returns null once `signal` is aborted.
 */
export async function layoutNotes(
  ids: readonly string[],
  ties: readonly (readonly [string, string])[],
  { before, signal }: { before?: NoteLayout; signal?: AbortSignal } = {},
): Promise<NoteLayout | null> {
  const isSettling = before !== undefined && ids.some((id) => before.places.has(id));
  const nodes = ids.map((id) => ({ id, ...(isSettling ? startOf(id, ties, before) : undefined) }));
  const ticks = isSettling ? SETTLE_TICKS : TICKS;
  const start = isSettling ? SETTLE_ALPHA : 1;
  const simulation = forceSimulation<{ id: string; x?: number; y?: number }>(nodes)
    .stop()
    .alpha(start)
    .alphaDecay(1 - (0.001 / start) ** (1 / ticks))
    .force(
      "tie",
      forceLink(ties.map(([source, target]) => ({ source, target })))
        .id((node) => (node as { id: string }).id)
        .distance(60),
    )
    .force("push", forceManyBody().strength(-140).distanceMax(600))
    .force("x", forceX().strength(0.05))
    .force("y", forceY().strength(0.05))
    .force("apart", forceCollide(APART / 2).iterations(2));

  let sliceEnd = performance.now() + SLICE_MS;
  for (let i = 0; i < ticks; i++) {
    if (performance.now() > sliceEnd) {
      await new Promise((resolve) => setTimeout(resolve));
      if (signal?.aborted) {
        return null;
      }
      sliceEnd = performance.now() + SLICE_MS;
    }
    simulation.tick();
  }
  return boxed(nodes as (Point & { id: string })[]);
}

/** Where `id` stood, or beside one it is tied to. Undefined leaves it to d3. */
function startOf(id: string, ties: readonly (readonly [string, string])[], { places }: NoteLayout): Point | undefined {
  const place = places.get(id);
  if (place) {
    return { ...place };
  }
  const tie = ties.find(([a, b]) => (a === id && places.has(b)) || (b === id && places.has(a)));
  const beside = tie && places.get(tie[0] === id ? tie[1] : tie[0]);
  return beside && { x: beside.x + APART, y: beside.y + APART };
}

function boxed(nodes: readonly (Point & { id: string })[]): NoteLayout {
  const least = { x: Number.POSITIVE_INFINITY, y: Number.POSITIVE_INFINITY };
  const most = { x: Number.NEGATIVE_INFINITY, y: Number.NEGATIVE_INFINITY };
  for (const { x, y } of nodes) {
    least.x = Math.min(least.x, x);
    least.y = Math.min(least.y, y);
    most.x = Math.max(most.x, x);
    most.y = Math.max(most.y, y);
  }
  const at = (value: number, from: number) => Math.round((value - from + MARGIN) * 10) / 10;
  return {
    width: nodes.length === 0 ? 0 : most.x - least.x + 2 * MARGIN,
    height: nodes.length === 0 ? 0 : most.y - least.y + 2 * MARGIN,
    places: new Map(nodes.map(({ id, x, y }) => [id, { x: at(x, least.x), y: at(y, least.y) }])),
  };
}
