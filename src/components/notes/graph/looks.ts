/** How large a 노트 is drawn, and whose names there is room for. Pure functions only. */
import type { Point } from "../../projects/graph/layout.ts";
import { APART } from "./layout.ts";

/** In px on the screen, at any zoom. */
export const LABEL_SIZE = 12;
const LABEL_HEIGHT = 16;
const LABEL_MAX = 160;
/** Between a 노트 and its name. */
export const LABEL_GAP = 3;

/** The radius of one tied to `ties` others, drawn `growth` times as large as far as it touches none beside it. */
export const radiusOf = (ties: number, growth = 1): number => Math.min((4 + 1.4 * Math.sqrt(ties)) * growth, APART / 2 - 1);

/** How much larger all are drawn when zoomed out to `scale`, so that they are still seen. In steps, as all are drawn anew. */
export function growthAt(scale: number): number {
  const wanted = Math.min(Math.max(0.6 / scale, 1), 2.2);
  return 2 ** (Math.round(Math.log2(wanted) * 4) / 4);
}

/** 한글 and the like are as wide as they are tall, and the rest about half. */
const widthOf = (letter: string) => LABEL_SIZE * (letter.charCodeAt(0) > 0x2e_7f ? 0.9 : 0.56);

/** `title` as far as there is room, with how wide that is. */
export function labelOf(title: string, max = LABEL_MAX): { text: string; width: number } {
  let width = 0;
  let text = "";
  for (const letter of title) {
    if (width + widthOf(letter) > max) {
      return { text: `${text.trimEnd()}…`, width: width + LABEL_SIZE };
    }
    width += widthOf(letter);
    text += letter;
  }
  return { text, width };
}

export interface Dot extends Point {
  id: string;
  radius: number;
  title: string;
}

export interface Label extends Point {
  id: string;
  text: string;
}

/**
 * The names there is room for at `scale`, none over another: those of the
 * first of `dots` before the rest. Each stands below its dot, middle at `x`.
 */
export function labelsAt(dots: readonly Dot[], scale: number): Label[] {
  // One name takes a few cells of this size, and two that touch share one.
  const cell = 48;
  const taken = new Map<string, { left: number; right: number; top: number; bottom: number }[]>();
  const labels: Label[] = [];
  for (const { id, x, y, radius, title } of dots) {
    const { text, width } = labelOf(title);
    const top = (y + radius) * scale + LABEL_GAP;
    const box = { left: x * scale - width / 2 - 2, right: x * scale + width / 2 + 2, top, bottom: top + LABEL_HEIGHT };
    const cells: string[] = [];
    for (let i = Math.floor(box.left / cell); i <= Math.floor(box.right / cell); i++) {
      for (let j = Math.floor(box.top / cell); j <= Math.floor(box.bottom / cell); j++) {
        cells.push(`${i} ${j}`);
      }
    }
    const isOver = cells.some((key) =>
      taken.get(key)?.some((o) => o.left < box.right && box.left < o.right && o.top < box.bottom && box.top < o.bottom),
    );
    if (isOver) {
      continue;
    }
    for (const key of cells) {
      taken.set(key, [...(taken.get(key) ?? []), box]);
    }
    labels.push({ id, text, x, y: y + radius });
  }
  return labels;
}
