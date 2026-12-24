/**
 * A body an agent changed (`convex/noteLines.ts`, ADR-0030) is one the editor
 * opens: every block it puts in, wherever a line can stand, fits the schema.
 */
import { describe, expect, it } from "vitest";
import type { Editor } from "@tiptap/core";
import type { DocNode } from "../../../../convex/noteDoc";
import { appendLines, docLines, replaceLines, replaceProblem, type NewLine } from "../../../../convex/noteLines";
import { noteExtensions, storedDoc } from "../extensions";
import { openEditor } from "./editor";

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
  it.each<[string, NewLine, string]>([
    ["text", { text: "새 글\n이어서" }, "새 글"],
    ["no text", { text: "" }, ""],
    ["a 태스크", { taskId: "task1" }, "task1"],
  ])("opens with any line replaced by %s", (_label, to, expected) => {
    const editor = open(HTML);
    const stored = JSON.parse(storedDoc(editor)) as DocNode;
    const lines = docLines(stored);
    expect(lines).toHaveLength(12);

    const replaceable = lines.filter((line) => replaceProblem(line, to) === null);
    // "하나" has a line nested under it, which a 태스크's checkbox cannot take.
    expect(replaceable).toHaveLength("taskId" in to ? 11 : 12);
    for (const line of replaceable) {
      const changed = replaceLines(stored, new Map([[line.node, to]]));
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
    const added = appendLines(stored, [{ text: "글" }, { taskId: "task1" }]);
    expect(docLines(reopened(editor, added)).map(({ kind }) => kind)).toEqual(["paragraph", "checkbox", "paragraph"]);
  });
});
