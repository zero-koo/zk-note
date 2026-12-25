/**
 * A body an agent changed (`convex/noteLines.ts`, ADR-0030) is one the editor
 * opens: every block it puts in, wherever a line can stand, fits the schema.
 */

import type { Editor } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import type { DocNode } from "../../../../convex/noteDoc.ts";
import {
  addRows,
  appendBlocks,
  docLines,
  type Line,
  type NewLine,
  readLine,
  replaceLines,
  replaceProblem,
  rowsFor,
  tableNode,
} from "../../../../convex/noteLines.ts";
import { noteExtensions, storedDoc } from "../extensions.ts";
import { openEditor } from "./editor.ts";

const HTML = [
  "<h2>제목</h2><p>글<br>둘째 줄</p><ul><li><p>하나</p><ul><li><p>안쪽</p></li></ul></li><li><p>둘</p></li></ul>",
  "<ol start='3'><li><p>셋</p></li><li><p>넷</p></li></ol><blockquote><p>인용</p></blockquote>",
  "<table><tr><th><p>머리</p></th></tr><tr><td><p>칸</p></td></tr></table><pre><code>코드</code></pre><p>끝</p>",
].join("");

const open = (content: string) => openEditor({ extensions: noteExtensions(), content });

/** What the editor stores of `doc` once it has opened it. */
function reopened(editor: Editor, doc: DocNode): DocNode {
  editor.schema.nodeFromJSON(doc).check();
  editor.commands.setContent(doc);
  return JSON.parse(storedDoc(editor)) as DocNode;
}

describe("a body with replaced lines", () => {
  const written = (markdown: string) => (line: Line) => readLine(line, markdown) as NewLine;
  it.each<[string, (line: Line) => NewLine, string]>([
    ["text", written("새 글\n이어서"), "새 글"],
    ["no text", written(""), ""],
    ["a 태스크", () => ({ taskId: "task1" }), "task1"],
  ])("opens with any line replaced by %s", (_label, to, expected) => {
    const editor = open(HTML);
    const stored = JSON.parse(storedDoc(editor)) as DocNode;
    const lines = docLines(stored);
    expect(lines).toHaveLength(12);

    const replaceable = lines.filter((line) => replaceProblem(line, to(line)) === null);
    // "하나" has a line nested under it, which a 태스크's checkbox cannot take.
    expect(replaceable).toHaveLength(expected === "task1" ? 11 : 12);
    for (const line of replaceable) {
      const changed = replaceLines(stored, new Map([[line.node, to(line)]]));
      expect(docLines(changed)).toHaveLength(lines.length);
      // The editor keeps an empty line after a checklist that ends the body.
      const opened = docLines(reopened(editor, changed)).slice(0, lines.length);
      const { node, textNode } = opened[lines.indexOf(line)];
      // A code block keeps both lines in one text.
      const [first] = (textNode.content?.[0].text ?? "").split("\n");
      expect(node.attrs?.taskId ?? first).toBe(expected);
      expect(opened.map(({ kind }) => kind)).toEqual(docLines(changed).map(({ kind }) => kind));
    }
  });

  it("opens with lines added to an empty body", () => {
    const editor = open("");
    const stored = JSON.parse(storedDoc(editor)) as DocNode;
    const added = appendBlocks(stored, [
      { blocks: [{ type: "paragraph", content: [{ type: "text", text: "글" }] }] },
      { taskId: "task1" },
    ]);
    expect(docLines(reopened(editor, added)).map(({ kind }) => kind)).toEqual(["paragraph", "checkbox", "paragraph"]);
  });
});

describe("a table an agent makes", () => {
  const blank = { header: ["", ""], rows: [["", ""]] };
  /** What the app stores, without its mark on the first block (ADR-0034), which an agent does not leave. */
  const stored = (editor: Editor): DocNode => {
    const [{ knowsTones: _, ...first }, ...rest] = (JSON.parse(storedDoc(editor)) as DocNode).content!;
    return { type: "doc", content: [first, ...rest] };
  };

  it("is stored as the app stores the one it inserts, and as the app adds a row to it", () => {
    const editor = open("");
    editor.commands.insertTable({ rows: 2, cols: 2, withHeaderRow: true });
    const [table] = stored(editor).content!;
    expect(tableNode(blank)).toEqual(table);

    editor
      .chain()
      .focus(editor.state.doc.firstChild!.nodeSize - 4)
      .addRowAfter()
      .run();
    const [grown] = stored(editor).content!;
    expect(grown.content).toHaveLength(3);
    expect(addRows({ type: "doc", content: [table] }, table, rowsFor(table, [["", ""]])).content).toEqual([grown]);
  });

  it("opens unchanged but for the empty line after it, and is edited as any other", () => {
    const editor = open("");
    const made = { type: "doc", content: [tableNode({ header: ["지표", "값"], rows: [["머지", "3\n건"]] })] };
    reopened(editor, made);
    expect(stored(editor).content).toEqual([...made.content!, { type: "paragraph" }]);

    editor.commands.focus(4);
    editor.commands.insertContent("새 ");
    editor.commands.addColumnAfter();
    const cells = docLines(stored(editor)).map(
      ({ inTable, textNode }) => inTable && [inTable.cell.row, inTable.cell.column, textNode.content?.[0].text],
    );
    expect(cells).toEqual([
      [1, 1, "새 지표"],
      [1, 2, undefined],
      [1, 3, "값"],
      [2, 1, "머지"],
      [2, 2, undefined],
      [2, 3, "3"],
      undefined,
    ]);
  });
});
