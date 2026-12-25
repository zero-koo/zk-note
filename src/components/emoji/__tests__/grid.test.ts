import { expect, it } from "vitest";
import { moveInGrid } from "../grid.ts";

/** Rows of 7: 0-2 | 3-9, 10-12 | 13-19. */
const SIZES = [3, 10, 7];

it.each([
  [1, "ArrowRight", 2],
  [2, "ArrowRight", 3],
  [3, "ArrowLeft", 2],
  [0, "ArrowLeft", 0],
  [19, "ArrowRight", 19],
  [1, "ArrowDown", 4],
  [4, "ArrowUp", 1],
  // A shorter row takes its last.
  [9, "ArrowUp", 2],
  [9, "ArrowDown", 12],
  [11, "ArrowDown", 14],
  [18, "ArrowUp", 12],
  [1, "ArrowUp", 1],
  [15, "ArrowDown", 15],
] as const)("from %i %s goes to %i", (at, key, to) => {
  expect(moveInGrid(SIZES, at, key)).toBe(to);
});
