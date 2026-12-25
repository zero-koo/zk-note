/** Moving by arrow keys in `EmojiPanel`: rows of `COLUMNS`, each section starting a row of its own. */

export const COLUMNS = 7;

export type ArrowKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";

/** @param at  Counted through all sections, whose sizes are `sizes`, as is the answer. */
export function moveInGrid(sizes: readonly number[], at: number, key: ArrowKey): number {
  const total = sizes.reduce((sum, size) => sum + size, 0);
  if (key === "ArrowLeft") {
    return Math.max(0, at - 1);
  }
  if (key === "ArrowRight") {
    return Math.min(total - 1, at + 1);
  }

  const rows: { start: number; size: number }[] = [];
  let before = 0;
  for (const size of sizes) {
    for (let i = 0; i < size; i += COLUMNS) {
      rows.push({ start: before + i, size: Math.min(COLUMNS, size - i) });
    }
    before += size;
  }
  const row = rows.findIndex(({ start, size }) => at < start + size);
  const next = rows[row + (key === "ArrowDown" ? 1 : -1)];
  return next ? next.start + Math.min(at - rows[row].start, next.size - 1) : at;
}
