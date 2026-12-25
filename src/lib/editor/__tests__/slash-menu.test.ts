/**
 * The slash menu's list and the blocks it puts in, on the real extension set.
 * The editor screen's tests cover opening and picking end to end.
 */

import type { Editor } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { noteExtensions } from "../extensions.ts";
import { insertCheckbox, insertSimpleBlock, matchSlashItems, slashAllowed } from "../slash-menu.ts";
import { openEditor } from "./editor.ts";
import * as h from "./html.ts";

const names = (query: string) => matchSlashItems(query).map((item) => item.name);

/** An editor holding `html`, with the cursor at the end of the text `after`. */
function at(html: string, after: string): Editor {
  const editor = openEditor({ extensions: noteExtensions(), content: html });
  let pos = -1;
  editor.state.doc.descendants((node, p) => {
    if (pos < 0 && node.isText && node.text?.includes(after)) {
      pos = p + node.text.indexOf(after) + after.length;
    }
  });
  editor.commands.setTextSelection(pos);
  return editor;
}

const slashRange = (editor: Editor) => {
  const { $from } = editor.state.selection;
  return { from: $from.start(), to: $from.pos };
};

describe("matchSlashItems", () => {
  it("lists every block in DESIGN.md's order when nothing is typed", () => {
    expect(names("")).toEqual([
      "태스크",
      "체크박스",
      "데일리 노트 링크",
      "노트 링크",
      "새 노트",
      "코드블록",
      "표",
      "이미지·파일",
      "이모지",
    ]);
  });

  it("finds a block by part of its name, an English alias, or its initial consonants", () => {
    expect(names("태")).toEqual(["태스크"]);
    expect(names("todo")).toEqual(["태스크"]);
    expect(names("할 일")).toEqual(["태스크"]);
    expect(names("체크박스")).toEqual(["체크박스"]);
    expect(names("checkbox")).toEqual(["체크박스"]);
    expect(names("CODE")).toEqual(["코드블록"]);
    expect(names("ㅋㄷ")).toEqual(["코드블록"]);
    expect(names("탯")).toEqual(["태스크"]);
    expect(names("태슼")).toEqual(["태스크"]);
    expect(names("링크")).toEqual(["데일리 노트 링크", "노트 링크"]);
  });

  it("finds nothing for words no block goes by", () => {
    expect(names("usr")).toEqual([]);
  });
});

describe("slashAllowed", () => {
  it("allows a line that holds only the typed /…", () => {
    const editor = at("<p>위</p><p>/표</p>", "/표");
    expect(slashAllowed(editor.state, slashRange(editor))).toBe(true);
  });

  it("does not open on a checkbox's line, which is the 태스크's title", () => {
    const editor = at(h.tasks(h.task("/표")), "/표");
    expect(slashAllowed(editor.state, slashRange(editor))).toBe(false);
  });

  it("does not open with text after the cursor", () => {
    const editor = at("<p>/표 뒤</p>", "/표");
    expect(slashAllowed(editor.state, slashRange(editor))).toBe(false);
  });
});

describe("insertSimpleBlock", () => {
  it("replaces /표 with a 3×3 table", () => {
    const editor = at("<p>/표</p>", "/표");
    insertSimpleBlock(editor, slashRange(editor), "table");
    const table = editor.state.doc.firstChild!;
    expect(table.type.name).toBe("table");
    expect(table.childCount).toBe(3);
    for (const row of table.children) {
      expect(row.childCount).toBe(3);
    }
    expect(editor.state.doc.textContent).toBe("");
  });

  it("turns the line into a code block", () => {
    const editor = at("<p>/code</p>", "/code");
    insertSimpleBlock(editor, slashRange(editor), "codeBlock");
    expect(editor.state.doc.firstChild!.type.name).toBe("codeBlock");
  });
});

describe("insertCheckbox", () => {
  const empty = (html: string) => {
    const editor = at(html, "/");
    editor.commands.deleteRange(slashRange(editor));
    return editor;
  };

  it("turns the empty line into a titled checkbox and leaves the cursor after the title", () => {
    const editor = empty("<p>위</p><p>/</p>");
    insertCheckbox(editor, { title: "우유 사기" });
    const list = editor.state.doc.child(1);
    expect(list.type.name).toBe("taskList");
    expect(list.childCount).toBe(1);
    expect(list.firstChild!.attrs.taskId).toBeNull();
    editor.commands.insertContent("!");
    expect(editor.state.doc.child(1).textContent).toBe("우유 사기!");
  });

  it("puts only a 태스크's id on the checkbox when it is a copy of one, to be shown once looked up", () => {
    const editor = empty("<p>/</p>");
    insertCheckbox(editor, { taskId: "abc123" });
    const item = editor.state.doc.firstChild!.firstChild!;
    expect(item.attrs.taskId).toBe("abc123");
    expect(item.attrs.filled).toBe(false);
    expect(item.textContent).toBe("");
  });

  it("joins the checkbox list right above instead of starting another", () => {
    const editor = empty(`${h.tasks(h.task("하나", { id: "a" }))}<p>/</p>`);
    insertCheckbox(editor, { title: "둘" });
    const list = editor.state.doc.firstChild!;
    expect(list.childCount).toBe(2);
    expect(list.lastChild!.textContent).toBe("둘");
    expect(editor.state.doc.child(1).type.name).not.toBe("taskList");
  });

  /** The top-level blocks: a checkbox list as its items' lines, a paragraph as `p:` and its text. */
  const blocks = (editor: Editor) => {
    const out: string[] = [];
    for (const node of editor.state.doc.children) {
      if (node.type.name === "taskList") {
        const items = node.children.map((item) =>
          item.attrs.taskId ? `#${item.attrs.taskId}` : item.firstChild!.textContent,
        );
        out.push(`tasks[${items.join(",")}]`);
      } else {
        out.push(`${node.type.name === "paragraph" ? "p" : node.type.name}:${node.textContent}`);
      }
    }
    return out;
  };
  const both = [
    ["a new 태스크", { title: "새것" }, "새것"],
    ["a copy of a 태스크", { taskId: "x" }, "#x"],
  ] as const;

  describe.each(both)("for %s, wherever the empty line is", (_, task, shown) => {
    it("right after a checkbox list, with an empty line below (the list is left by Enter twice)", () => {
      const editor = empty(`${h.tasks(h.task("하나", { id: "a" }))}<p>/</p><p></p>`);
      insertCheckbox(editor, task);
      expect(blocks(editor)).toEqual([`tasks[#a,${shown}]`, "p:"]);
    });

    it("right before a checkbox list", () => {
      const editor = empty(`<p>위</p><p>/</p>${h.tasks(h.task("하나", { id: "a" }))}`);
      insertCheckbox(editor, task);
      expect(blocks(editor).slice(0, 2)).toEqual(["p:위", `tasks[${shown},#a]`]);
    });

    it("between two checkbox lists, which become one", () => {
      const editor = empty(`${h.tasks(h.task("하나", { id: "a" }))}<p>/</p>${h.tasks(h.task("셋", { id: "c" }))}`);
      insertCheckbox(editor, task);
      expect(blocks(editor)[0]).toBe(`tasks[#a,${shown},#c]`);
    });

    it("between empty lines, which stay", () => {
      const editor = empty("<p>위</p><p></p><p>/</p><p></p><p>아래</p>");
      insertCheckbox(editor, task);
      expect(blocks(editor)).toEqual(["p:위", "p:", `tasks[${shown}]`, "p:", "p:아래"]);
    });

    it("at the end of the 노트", () => {
      const editor = empty("<p>위</p><p>/</p>");
      insertCheckbox(editor, task);
      expect(blocks(editor).slice(0, 2)).toEqual(["p:위", `tasks[${shown}]`]);
    });

    it("in a bullet list's line, where a checkbox list cannot stand, right after it", () => {
      const editor = empty("<ul><li><p>/</p></li></ul>");
      insertCheckbox(editor, task);
      const item = editor.state.doc.firstChild!.firstChild!;
      expect(item.childCount).toBe(2);
      expect(item.lastChild!.type.name).toBe("taskList");
    });
  });

  it("makes a checkbox under another's line a checkbox of its detail", () => {
    const editor = empty(h.tasks(h.task("하나", { id: "a" }, "<p>/</p>")));
    insertCheckbox(editor, { title: "하위" });
    const item = editor.state.doc.firstChild!.firstChild!;
    expect(item.childCount).toBe(2);
    expect(item.lastChild!.type.name).toBe("taskList");
    expect(item.lastChild!.textContent).toBe("하위");
  });
});
