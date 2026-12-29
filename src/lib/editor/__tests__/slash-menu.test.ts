/**
 * The slash menu's list and the blocks it puts in, on the real extension set.
 * The editor screen's tests cover opening and picking end to end.
 */

import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { describe, expect, it } from "vitest";
import { initials, keystrokes } from "../../hangul.ts";
import { noteExtensions } from "../extensions.ts";
import {
  canPut,
  insertCheckbox,
  insertSimpleBlock,
  matchSlashItems,
  SLASH_ITEMS,
  type SlashBlock,
  slashAllowed,
} from "../slash-menu.ts";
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
      "제목 1",
      "제목 2",
      "제목 3",
      "글머리 목록",
      "번호 목록",
      "인용",
      "코드블록",
      "표",
      "구분선",
      "데일리 노트 링크",
      "노트 링크",
      "새 노트",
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

  it.each([
    ["제목", ["제목 1", "제목 2", "제목 3"]],
    ["heading", ["제목 1", "제목 2", "제목 3"]],
    ["제목2", ["제목 2"]],
    ["h1", ["제목 1"]],
    ["h3", ["제목 3"]],
    ["ㅈㅁ", ["제목 1", "제목 2", "제목 3"]],
    ["목록", ["글머리 목록", "번호 목록"]],
    ["글머리 기호", ["글머리 목록"]],
    ["bullet", ["글머리 목록"]],
    ["번호", ["번호 목록"]],
    ["number", ["번호 목록"]],
    ["인용", ["인용"]],
    ["quote", ["인용"]],
    ["구분", ["구분선"]],
    ["divider", ["구분선"]],
    ["hr", ["구분선"]],
  ])("finds the basic blocks by %s", (query, found) => {
    expect(names(query)).toEqual(found);
  });

  it("finds first what it found first before the basic blocks came, whatever part of a word is typed", () => {
    const old = SLASH_ITEMS.slice(0, 9);
    expect(old.at(-1)?.block).toBe("emoji");
    const queries = new Set(
      old
        .flatMap(({ name, aliases }) => [name, ...aliases])
        .flatMap((word) => [word, keystrokes(word), initials(word)])
        .flatMap((word) => [...word].flatMap((_, from) => [...word].map((__, to) => word.slice(from, to + 1))))
        .filter((query) => query.trim() !== ""),
    );
    for (const query of queries) {
      const found = matchSlashItems(query);
      const first = found.find((item) => old.includes(item));
      expect([query, first && found[0].name]).toEqual([query, first?.name]);
    }
  });

  it("goes on over a space a name has, and stops at any other", () => {
    expect(names("제목 ")).toEqual(["제목 1", "제목 2", "제목 3"]);
    expect(names("제목 1")).toEqual(["제목 1"]);
    expect(names("노트 ")).toEqual(["데일리 노트 링크", "노트 링크"]);
    expect(names("표 ")).toEqual([]);
    expect(names(" 표")).toEqual([]);
    expect(names(" ")).toEqual([]);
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

describe("the basic blocks", () => {
  const put = (html: string, block: Parameters<typeof insertSimpleBlock>[2]) => {
    const editor = at(html, "/x");
    insertSimpleBlock(editor, slashRange(editor), block);
    return editor;
  };
  /** The document in short: a block's type, with what is in it, and `|` where the cursor is. */
  const shape = (editor: Editor) => {
    const { doc, selection } = editor.state;
    const show = (node: ProseMirrorNode, pos: number): string => {
      if (node.isTextblock) {
        const cursor = selection.from - pos - 1;
        const { textContent: text } = node;
        const isHere = cursor >= 0 && cursor <= text.length;
        const name = node.type.name === "heading" ? `h${node.attrs.level}` : node.type.name.slice(0, 1);
        return `${name}:${isHere ? `${text.slice(0, cursor)}|${text.slice(cursor)}` : text}`;
      }
      const parts: string[] = [];
      node.forEach((child, offset) => {
        parts.push(show(child, pos + 1 + offset));
      });
      return node.isLeaf ? node.type.name : `${node.type.name}(${parts.join(" ")})`;
    };
    const blocks: string[] = [];
    doc.forEach((node, offset) => {
      blocks.push(show(node, offset));
    });
    return blocks.join(" ");
  };

  it.each([
    ["heading1", "p:위 h1:| p:아래"],
    ["heading2", "p:위 h2:| p:아래"],
    ["heading3", "p:위 h3:| p:아래"],
    ["bulletList", "p:위 bulletList(listItem(p:|)) p:아래"],
    ["orderedList", "p:위 orderedList(listItem(p:|)) p:아래"],
    ["blockquote", "p:위 blockquote(p:|) p:아래"],
    ["divider", "p:위 horizontalRule p:| p:아래"],
  ] as const)("puts a %s in place of the line, and undo takes it back alone", (block, made) => {
    const editor = put("<p>위</p><p>/x</p><p>아래</p>", block);
    expect(shape(editor)).toBe(made);
    editor.commands.insertContent("글");
    expect(shape(editor)).toBe(made.replace("|", "글|"));
    editor.commands.undo();
    expect(shape(editor)).toBe(made);
    editor.commands.undo();
    expect(shape(editor)).toBe("p:위 p:/x| p:아래");
  });

  it.each([
    ["the body", "<p>위</p><p>/x</p><p>아래</p>", "p:위 bulletList(listItem(p:|)) p:아래"],
    ["a quote", "<blockquote><p>가</p><p>/x</p><p>나</p></blockquote>", "blockquote(p:가 bulletList(listItem(p:|)) p:나)"],
    [
      "a 태스크's detail",
      h.tasks(h.task("하나", { id: "a" }, "<p>/x</p><p>나</p>")),
      "taskList(taskItem(p:하나 bulletList(listItem(p:|)) p:나))",
    ],
    [
      "a second line of a bullet",
      "<ul><li><p>가</p><p>/x</p></li></ul>",
      "bulletList(listItem(p:가 bulletList(listItem(p:|))))",
    ],
    ["a bullet", "<ul><li><p>가</p></li><li><p>/x</p></li></ul>", "bulletList(listItem(p:가) listItem(p:|))"],
    [
      "a table's cell",
      "<table><tr><td><p>/x</p></td><td><p>나</p></td></tr></table>",
      "table(tableRow(tableCell(bulletList(listItem(p:|))) tableCell(p:나)))",
    ],
    [
      "a quote in a cell",
      "<table><tr><td><blockquote><p>/x</p></blockquote></td></tr></table>",
      "table(tableRow(tableCell(blockquote(bulletList(listItem(p:|))))))",
    ],
  ])("puts a 체크박스 in place of the line in %s", (_, html, made) => {
    const editor = put(html, "plainCheckbox");
    expect(shape(editor).replace(/ p:$/u, "")).toBe(made);
    expect(editor.state.selection.$from.node(-1).attrs.checked).toBe(false);
  });

  it("uses the empty line that is there after a rule", () => {
    expect(shape(put("<p>/x</p><p></p>", "divider"))).toBe("horizontalRule p:|");
    expect(shape(put("<p>/x</p>", "divider"))).toBe("horizontalRule p:|");
  });

  it("joins the list beside it", () => {
    expect(shape(put("<ul><li><p>하나</p></li></ul><p>/x</p><p>끝</p>", "bulletList"))).toBe(
      "bulletList(listItem(p:하나) listItem(p:|)) p:끝",
    );
  });

  it("takes an item out of its list, with what is under it", () => {
    const html = "<ul><li><p>가</p></li><li><p>/x</p><ul><li><p>나</p></li></ul></li><li><p>다</p></li></ul>";
    expect(shape(put(html, "heading1")).replace(/ p:$/u, "")).toBe(
      "bulletList(listItem(p:가)) h1:| bulletList(listItem(p:나) listItem(p:다))",
    );
    expect(shape(put(html, "orderedList")).replace(/ p:$/u, "")).toBe(
      "bulletList(listItem(p:가)) orderedList(listItem(p:| bulletList(listItem(p:나)))) bulletList(listItem(p:다))",
    );
  });

  it("changes only the line it is on in a quote and in a table", () => {
    expect(shape(put("<blockquote><p>가</p><p>/x</p></blockquote><p>끝</p>", "heading2"))).toBe("blockquote(p:가 h2:|) p:끝");
    expect(shape(put("<table><tr><td><p>/x</p></td><td><p>나</p></td></tr></table><p>끝</p>", "bulletList"))).toBe(
      "table(tableRow(tableCell(bulletList(listItem(p:|))) tableCell(p:나))) p:끝",
    );
  });

  it("keeps the 태스크 under a line, and stays in the detail of one", () => {
    const editor = put(
      `${h.tasks(h.task("하나", { id: "a" }, "<p>/x</p>", h.tasks(h.task("둘", { id: "b" }))))}`,
      "heading1",
    );
    const item = editor.state.doc.firstChild!.firstChild!;
    expect(item.children.map(({ type }) => type.name)).toEqual(["paragraph", "heading", "taskList"]);
    expect(item.lastChild!.firstChild!.attrs.taskId).toBe("b");
  });

  it.each<[string, string, SlashBlock[]]>([
    ["a line of text", "<p>/x</p>", []],
    ["a heading", "<h2>/x</h2>", ["heading2"]],
    ["a bullet", "<ul><li><p>/x</p></li></ul>", ["bulletList", "divider"]],
    ["a second line of a bullet", "<ul><li><p>가</p><p>/x</p></li></ul>", []],
    ["a number", "<ol><li><p>/x</p></li></ol>", ["orderedList", "divider"]],
    ["a quote", "<blockquote><p>/x</p></blockquote>", ["blockquote"]],
    ["a bullet in a quote", "<blockquote><ul><li><p>/x</p></li></ul></blockquote>", ["bulletList", "blockquote", "divider"]],
    ["a 체크박스", '<ul><li data-check="true"><p>/x</p></li></ul>', ["plainCheckbox", "divider"]],
    ["a table's cell", "<table><tr><td><p>/x</p></td></tr></table>", ["table"]],
    ["a table's heading", "<table><tr><th><p>/x</p></th></tr></table>", ["table"]],
    [
      "a quote in a table's cell",
      "<table><tr><td><blockquote><p>/x</p></blockquote></td></tr></table>",
      ["table", "blockquote"],
    ],
    ["a 태스크's detail", h.tasks(h.task("하나", { id: "a" }, "<p>/x</p>")), []],
  ])("leaves out of the menu what changes nothing or cannot stand on %s", (_, html, left) => {
    const { state } = at(html, "/x");
    const out = SLASH_ITEMS.filter(({ block }) => !canPut(state, block)).map(({ block }) => block);
    expect(out).toEqual(left);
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

    it("on a bullet, which it turns into it", () => {
      const editor = empty("<ul><li><p>위</p></li><li><p>/</p></li></ul>");
      insertCheckbox(editor, task);
      expect(blocks(editor).slice(0, 2)).toEqual(["bulletList:위", `tasks[${shown}]`]);
    });

    it("after a line that holds something by now, which stays", () => {
      const editor = at("<p>위</p><p>아래</p>", "위");
      insertCheckbox(editor, task);
      expect(blocks(editor).slice(0, 3)).toEqual(["p:위", `tasks[${shown}]`, "p:아래"]);
    });
  });

  it("puts what is under a bullet in a new 태스크, and after a copy of one, whose own detail would replace it", () => {
    const html = '<ul><li data-check="true"><p>/</p><p>글</p><ul><li><p>목록</p></li></ul></li></ul>';
    const made = empty(html);
    insertCheckbox(made, { title: "새것" });
    expect(made.state.doc.firstChild!.textContent).toBe("새것글목록");
    const copy = empty(html);
    insertCheckbox(copy, { taskId: "x" });
    expect(blocks(copy).slice(0, 3)).toEqual(["tasks[#x]", "p:글", "bulletList:목록"]);
    expect(copy.state.doc.firstChild!.firstChild!.childCount).toBe(1);
    copy.commands.undo();
    expect(copy.state.doc.textContent).toBe("글목록");
  });

  it("leaves the 태스크 whose title is empty, and puts the checkbox under it", () => {
    const editor = empty(h.tasks(h.task("/", { id: "a" })));
    insertCheckbox(editor, { taskId: "x" });
    const item = editor.state.doc.firstChild!.firstChild!;
    expect(item.attrs.taskId).toBe("a");
    expect(item.lastChild!.firstChild!.attrs.taskId).toBe("x");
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
