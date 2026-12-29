/** 체크박스 (ADR-0032) on the real extension set: typed, split, copied, exported, and turned into a 태스크's and back. */

import type { Editor, JSONContent } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";
import { BlockMenu, convertBlocks } from "../block-menu.ts";
import { noteExtensions, storedDoc } from "../extensions.ts";
import { toMarkdown } from "../markdown.ts";
import { insertSimpleBlock } from "../slash-menu.ts";
import { openEditor } from "./editor.ts";
import { IMAGE, link, task, tasks } from "./html.ts";

const open = (content: string | JSONContent) =>
  openEditor({
    element: document.body.appendChild(document.createElement("div")),
    extensions: [...noteExtensions(), BlockMenu],
    content,
  });
afterEach(() => document.body.replaceChildren());
const plain = (text: string, checked: boolean, ...under: string[]) =>
  `<li data-check="${checked}"><p>${text}</p>${under.join("")}</li>`;
const ul = (...items: string[]) => `<ul>${items.join("")}</ul>`;

/** Types `text` a key at a time, as input rules see it. */
function type(editor: Editor, text: string): void {
  for (const key of text) {
    const { from, to } = editor.state.selection;
    if (!editor.view.someProp("handleTextInput", (handle) => handle(editor.view, from, to, key, () => editor.state.tr))) {
      editor.view.dispatch(editor.state.tr.insertText(key, from, to));
    }
  }
}

const plainToTask = (editor: Editor, pos: number) =>
  convertBlocks(editor, [{ pos, node: editor.state.doc.nodeAt(pos)! }], "task", []);
const taskToPlain = (editor: Editor, pos: number) =>
  convertBlocks(editor, [{ pos, node: editor.state.doc.nodeAt(pos)! }], "plainCheckbox", []);

function press(editor: Editor, key: "Enter" | "Tab"): void {
  editor.view.dom.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
}

function caretAfter(editor: Editor, text: string): void {
  let end = -1;
  editor.state.doc.descendants((node, pos) => {
    if (node.isText && node.text === text) {
      end = pos + node.nodeSize;
    }
  });
  editor.commands.setTextSelection(end);
}

function posOf(editor: Editor, typeName: string, text: string): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === typeName && node.firstChild?.textContent === text) {
      found = pos;
    }
  });
  return found;
}

function markOf({ type: name, attrs }: JSONContent): string {
  const checked = attrs?.checked;
  if (name === "taskItem") {
    return checked ? "[x] " : "[ ] ";
  }
  if (typeof checked !== "boolean") {
    return "- ";
  }
  return checked ? "(x) " : "( ) ";
}

/** The document in short: `( )` and `(x)` a 체크박스, `[ ]` a 태스크's, `-` a bullet, what is under one indented. */
function outline(editor: Editor): string[] {
  const lines: string[] = [];
  const walk = (node: JSONContent, depth: number) => {
    if (node.type === "listItem" || node.type === "taskItem") {
      const [line, ...under] = node.content!;
      lines.push(`${"  ".repeat(depth)}${markOf(node)}${textOf(line)}`);
      for (const block of under) {
        walk(block, depth + 1);
      }
    } else if (node.type === "bulletList" || node.type === "taskList" || node.type === "orderedList" || node.type === "doc") {
      for (const child of node.content ?? []) {
        walk(child, depth);
      }
    } else if (textOf(node)) {
      lines.push(`${"  ".repeat(depth)}${textOf(node)}`);
    }
  };
  walk(editor.getJSON(), 0);
  return lines;
}
const textOf = (node: JSONContent): string =>
  node.type === "image" ? "<image>" : (node.text ?? (node.content ?? []).map(textOf).join(""));

describe("making one", () => {
  it.each([
    ["( ) 여권", "( ) 여권"],
    ["() 여권", "( ) 여권"],
    ["(x) 여권", "(x) 여권"],
    ["- ( ) 여권", "( ) 여권"],
    ["[ ] 여권", "[ ] 여권"],
    ["(가) 여권", "(가) 여권"],
  ])("types %s as %s", (typed, shown) => {
    const editor = open("");
    type(editor, typed);
    expect(outline(editor)).toEqual([shown]);
  });

  it("comes out of a list of numbers when typed in it", () => {
    const editor = open("<ol><li><p>하나</p></li><li><p></p></li><li><p>셋</p></li></ol>");
    editor.commands.setTextSelection(posOf(editor, "listItem", "") + 2);
    type(editor, "(x) 여권");
    expect(editor.state.doc.children.map(({ type: { name } }) => name).slice(0, 3)).toEqual([
      "orderedList",
      "bulletList",
      "orderedList",
    ]);
    expect(outline(editor)).toEqual(["- 하나", "(x) 여권", "- 셋"]);
  });

  it("leaves ( ) as typed in a 태스크's title", () => {
    const editor = open("");
    type(editor, "[ ] ( ) 여권");
    expect(outline(editor)).toEqual(["[ ] ( ) 여권"]);
  });

  it("goes on with Enter, not ticked, and ends with Enter on an empty one", () => {
    const editor = open("");
    type(editor, "(x) 여권");
    press(editor, "Enter");
    type(editor, "충전기");
    press(editor, "Enter");
    press(editor, "Enter");
    type(editor, "글");
    expect(outline(editor)).toEqual(["(x) 여권", "( ) 충전기", "글"]);
  });

  it("nests with Tab, and Enter on an empty inner one goes on with the outer kind", () => {
    const editor = open("");
    type(editor, "(x) 가방");
    press(editor, "Enter");
    press(editor, "Tab");
    type(editor, "여권");
    press(editor, "Enter");
    press(editor, "Enter");
    type(editor, "신발");
    expect(outline(editor)).toEqual(["(x) 가방", "  ( ) 여권", "( ) 신발"]);
  });

  it("leaves bullets bullets on Enter", () => {
    const editor = open("");
    type(editor, "- 하나");
    press(editor, "Enter");
    type(editor, "둘");
    expect(outline(editor)).toEqual(["- 하나", "- 둘"]);
  });

  it("comes from the slash menu, joining the list above", () => {
    const editor = open(`${ul(plain("여권", true))}<p>/체크</p>`);
    caretAfter(editor, "/체크");
    const { $from } = editor.state.selection;
    insertSimpleBlock(editor, { from: $from.start(), to: $from.pos }, "plainCheckbox");
    type(editor, "충전기");
    expect(outline(editor)).toEqual(["(x) 여권", "( ) 충전기"]);
    expect(editor.state.doc.firstChild!.childCount).toBe(2);
  });
});

describe("keeping one", () => {
  it("is stored and opened with its tick, and copied as HTML", () => {
    const editor = open(ul(plain("여권", true), "<li><p>메모</p></li>", plain("충전기", false)));
    const shown = ["(x) 여권", "- 메모", "( ) 충전기"];
    expect(outline(open(JSON.parse(storedDoc(editor))))).toEqual(shown);
    expect(outline(open(editor.getHTML()))).toEqual(shown);
  });

  it("ticks from its box, which undo takes back", () => {
    const editor = open(ul(plain("여권", false)));
    const box = () => editor.view.dom.querySelector<HTMLInputElement>("li[data-check] input")!;
    box().click();
    expect(outline(editor)).toEqual(["(x) 여권"]);
    editor.commands.undo();
    expect(outline(editor)).toEqual(["( ) 여권"]);
    expect(box().checked).toBe(false);
  });

  it("is written to .md as a checkbox, in a table too", () => {
    const list = ul(plain("여권", true), plain("충전기", false, ul("<li><p>선</p></li>")));
    expect(toMarkdown(open(list).getJSON()).trimEnd()).toBe("- [x] 여권\n- [ ] 충전기\n  - 선");
    expect(toMarkdown(open(`<table><tr><td>${list}</td></tr></table>`).getJSON())).toContain("[x] 여권");
  });
});

describe("turning one into the other", () => {
  it("makes a 태스크's checkbox in the middle of a list, what is under it its 상세", () => {
    const editor = open(ul(plain("하나", false), plain("둘", true, ul(plain("안쪽", false))), "<li><p>셋</p></li>"));
    caretAfter(editor, "둘");
    plainToTask(editor, posOf(editor, "listItem", "둘"));
    type(editor, "!");
    expect(outline(editor)).toEqual(["( ) 하나", "[x] 둘!", "  ( ) 안쪽", "- 셋"]);
  });

  it("joins the 태스크 list next to it", () => {
    const editor = open(`${tasks(task("위", { id: "a" }))}${ul(plain("가운데", false))}${tasks(task("아래", { id: "b" }))}`);
    plainToTask(editor, posOf(editor, "listItem", "가운데"));
    expect(outline(editor)).toEqual(["[ ] 위", "[ ] 가운데", "[ ] 아래"]);
    expect(editor.state.doc.firstChild!.childCount).toBe(3);
  });

  it("puts an image on the line under it, since a title is plain text", () => {
    const editor = open(ul(`<li data-check="false"><p>표 ${IMAGE.replace(/<\/?p>/gu, "")}</p></li>`));
    plainToTask(editor, 1);
    expect(outline(editor)).toEqual(["[ ] 표 ", "  <image>"]);
  });

  it("keeps the title, the tick and the 상세 of a 태스크, the 태스크 in it staying 태스크", () => {
    const detail = [`<p>메모 ${link("회의록", "n1")}</p>`, tasks(task("하위", { id: "c" }))];
    const editor = open(
      tasks(task("앞", { id: "a" }), task("장보기", { id: "b", done: true }, ...detail), task("뒤", { id: "d" })),
    );
    taskToPlain(editor, posOf(editor, "taskItem", "장보기"));
    expect(outline(editor)).toEqual(["[ ] 앞", "(x) 장보기", "  메모 ", "  [ ] 하위", "[ ] 뒤"]);
    expect(storedDoc(editor)).toContain('"noteId":"n1"');
    editor.commands.undo();
    expect(outline(editor)[1]).toBe("[x] 장보기");
    expect(editor.state.doc.firstChild!.child(1).attrs.taskId).toBe("b");
  });

  it("goes on with the numbers after it in a numbered list", () => {
    const editor = open(`<ol start="3">${plain("셋", false)}${plain("넷", false)}${plain("다섯", false)}</ol>`);
    plainToTask(editor, posOf(editor, "listItem", "넷"));
    expect(editor.state.doc.child(2).attrs.start).toBe(5);
  });
});
