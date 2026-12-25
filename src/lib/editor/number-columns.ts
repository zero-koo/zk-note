/**
 * Lines a 표's number columns up on the right (DESIGN.md 「표」). A column is
 * one of numbers when every cell under its header that says something says a
 * number, so this is drawn from the text and never stored. A cell with an
 * alignment of its own keeps it.
 */
import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { TableMap } from "@tiptap/pm/tables";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { known } from "../known.ts";

const NUMBER = String.raw`[-+−]?[₩$€¥£]?\d[\d,]*(?:\.\d+)?\s*%?`;
/** "1,284", "-3.5%", "₩12,000" or "812 / 1,284". */
const NUMBERS = new RegExp(String.raw`^${NUMBER}(?:\s*/\s*${NUMBER})?$`, "u");
/** What stands for no number. */
const BLANK = /^[-–—]?$/u;

export const NumberColumns = Extension.create({
  name: "numberColumns",
  addProseMirrorPlugins() {
    const key = new PluginKey<DecorationSet>("numberColumns");
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: (_, state) => draw(state.doc),
          apply: (tr, prev) => (tr.docChanged ? draw(tr.doc) : prev),
        },
        props: { decorations: (state) => key.getState(state) },
      }),
    ];
  },
});

const cellAt = (table: ProseMirrorNode, at: number) => known(table.nodeAt(at), "a cell of the table");

function draw(doc: ProseMirrorNode): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "table") {
      return !node.isTextblock;
    }
    for (const at of numberCells(node)) {
      const from = pos + 1 + at;
      decorations.push(Decoration.node(from, from + cellAt(node, at).nodeSize, { "data-number": "" }));
    }
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

/** Where the cells of the number columns are in `table`, their headers included. */
function numberCells(table: ProseMirrorNode): Set<number> {
  const map = TableMap.get(table);
  const found = new Set<number>();
  for (let column = 0; column < map.width; column++) {
    const cells = map.cellsInRect({ left: column, right: column + 1, top: 0, bottom: map.height });
    const said = cells
      .map((at) => cellAt(table, at))
      .filter((cell) => cell.type.name !== "tableHeader")
      .map((cell) => cell.textContent.trim())
      .filter((text) => !BLANK.test(text));
    if (said.length > 0 && said.every((text) => NUMBERS.test(text))) {
      for (const at of cells) {
        found.add(at);
      }
    }
  }
  return found;
}
