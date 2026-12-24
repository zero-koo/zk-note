/** Which columns of a 표 line up as numbers, through the real 노트 extension set. */
import { describe, expect, it } from "vitest";
import { noteExtensions, storedDoc } from "../extensions";
import { openEditor } from "./editor";

/** A 표 of these rows, the first its header. */
function open(...rows: string[][]) {
  const cells = (row: string[], tag: string) => row.map((text) => `<${tag}><p>${text}</p></${tag}>`).join("");
  const content = `<table>${rows.map((row, i) => `<tr>${cells(row, i === 0 ? "th" : "td")}</tr>`).join("")}</table>`;
  return openEditor({ element: document.createElement("div"), extensions: noteExtensions(), content });
}
const shown = (editor: ReturnType<typeof open>) =>
  [...editor.view.dom.querySelectorAll("[data-number]")].map((cell) => cell.textContent);

describe("표의 숫자 열", () => {
  it.each(["1,284", "-3.5%", "₩12,000", "812 / 1,284", "0"])("lines up a column of %s with its header", (number) => {
    expect(shown(open(["단계", "진행"], ["백필", number]))).toEqual(["진행", number]);
  });

  it("takes a dash or an empty cell for no number", () => {
    expect(shown(open(["진행"], ["—"], ["12"], [""]))).toEqual(["진행", "—", "12", ""]);
  });

  it.each([
    ["one cell of text", ["12"], ["노트 1,284개"]],
    ["no number at all", ["—"], [""]],
  ])("leaves a column with %s", (_, ...rows) => {
    expect(shown(open(["진행"], ...rows))).toEqual([]);
  });

  it("follows what is typed, and stores nothing", () => {
    const editor = open(["진행"], ["12"]);
    const cell = (type: string, text: string) => ({
      type,
      attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null },
      content: [{ type: "paragraph", content: [{ type: "text", text }] }],
    });
    expect(JSON.parse(storedDoc(editor)).content[0]).toEqual({
      type: "table",
      knowsTones: true,
      content: [
        { type: "tableRow", content: [cell("tableHeader", "진행")] },
        { type: "tableRow", content: [cell("tableCell", "12")] },
      ],
    });
    editor.commands.insertContentAt(editor.state.doc.content.size - 4, "개");
    expect(shown(editor)).toEqual([]);
  });
});
