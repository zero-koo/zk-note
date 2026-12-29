/** What the block menu does (zk-note#44), on the real extension set. */

import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrashedTask } from "~/lib/drafts/edits.ts";
import type { Id } from "../../../../convex/_generated/dataModel.js";
import type { DocNode } from "../../../../convex/noteDoc.ts";
import { noop } from "../../noop.ts";
import { keysOf } from "../../shortcuts.ts";
import { adoptDoc } from "../adopt-doc.ts";
import {
  actionsFor,
  BlockMenu,
  convertBlocks,
  deleteBlocks,
  duplicateBlocks,
  insertBelow,
  moveBlocks,
  moveBlocksTo,
  pickedRows,
  setTarget,
  targetRows,
} from "../block-menu.ts";
import { blocksOf, canMove, gapAfter, gapBefore, type Row, rangeOf, rowsIn } from "../blocks.ts";
import { noteExtensions } from "../extensions.ts";
import { BLOCK_KINDS, type BlockKind } from "../kinds.ts";
import {
  canPut,
  closeSlashMenu,
  insertCheckbox,
  insertSimpleBlock,
  openSlashMenu,
  SLASH_MENU_KEY,
  SlashMenuExtension,
} from "../slash-menu.ts";
import { openEditor } from "./editor.ts";
import { IMAGE, link, TABLE, task, tasks } from "./html.ts";

const open = (content: string) =>
  openEditor({
    element: document.body.appendChild(document.createElement("div")),
    extensions: [...noteExtensions(), BlockMenu],
    // With the empty last line that the editor puts in at the first change.
    content: `${content}<p></p>`,
  });
afterEach(() => document.body.replaceChildren());

const p = (text: string) => `<p>${text}</p>`;
const ul = (...items: string[]) => `<ul>${items.map((item) => `<li>${item}</li>`).join("")}</ul>`;
const ol = (...items: string[]) => `<ol>${items.map((item) => `<li>${item}</li>`).join("")}</ol>`;
const box = (text: string, checked = false) => `<ul><li data-check="${checked}"><p>${text}</p></li></ul>`;

/** The body in short, one line a row, what is under an item indented. */
function outline({ state: { doc } }: Editor): string[] {
  const lines: string[] = [];
  const mark = (list: ProseMirrorNode | null, item: ProseMirrorNode, index: number) => {
    if (item.type.name === "taskItem") {
      return `[${item.attrs.checked ? "x" : " "}] `;
    }
    if (typeof item.attrs.checked === "boolean") {
      return `(${item.attrs.checked ? "x" : " "}) `;
    }
    return list?.type.name === "orderedList" ? `${list.attrs.start + index}. ` : "- ";
  };
  const walk = (node: ProseMirrorNode, depth: number, parent: ProseMirrorNode | null, index: number) => {
    const { name } = node.type;
    if (name === "listItem" || name === "taskItem") {
      lines.push("  ".repeat(depth) + mark(parent, node, index) + node.firstChild!.textContent);
      node.children.slice(1).forEach((child, at) => {
        walk(child, depth + 1, node, at);
      });
    } else if (name.endsWith("List")) {
      node.forEach((child, _, at) => {
        walk(child, depth, node, at);
      });
    } else if (name === "blockquote") {
      lines.push(...node.children.map((child) => `> ${child.textContent}`));
    } else if (name === "heading") {
      lines.push(`${"  ".repeat(depth)}${"#".repeat(node.attrs.level)} ${node.textContent}`);
    } else if (name === "codeBlock") {
      lines.push(`\`${node.textContent}\``);
    } else {
      lines.push("  ".repeat(depth) + (name === "table" || name === "image" ? `<${name}>` : textIn(node)));
    }
  };
  doc.forEach((node, _, index) => {
    walk(node, 0, doc, index);
  });
  // The editor keeps an empty line at the end.
  return lines.at(-1) === "" ? lines.slice(0, -1) : lines;
}
const textIn = (node: ProseMirrorNode) =>
  node.children.map((child) => (child.type.name === "image" ? "<image>" : (child.text ?? child.textContent))).join("");

function allRows(doc: ProseMirrorNode): Row[] {
  const under = (one: Row): Row[] => [
    one,
    ...(/Item$/u.test(one.node.type.name) ? rowsIn(one.node, one.pos).flatMap(under) : []),
  ];
  return rowsIn(doc, null).flatMap(under);
}
const row = ({ state: { doc } }: Editor, text: string): Row => {
  const found = allRows(doc).find(
    ({ node }) => (/Item$/u.test(node.type.name) ? node.firstChild! : node).textContent === text,
  );
  if (!found) {
    throw new Error(`No row says ${text}`);
  }
  return found;
};
const rows = (editor: Editor, ...texts: string[]) => texts.map((text) => row(editor, text));

/** Stands in for the 노트's 태스크: makes ids, and keeps which are in the 휴지통. */
function withTasks(editor: Editor) {
  const made: string[] = [];
  const trashed = new Set<string>();
  const { blockMenu } = editor.storage;
  blockMenu.makeTask = (doc, pos) => {
    made.push(doc.nodeAt(pos)!.firstChild!.textContent);
    return { _id: `new${made.length}` as Id<"tasks"> } as TrashedTask;
  };
  blockMenu.onTrash = ({ _id }, to) => void (to ? trashed.add(_id) : trashed.delete(_id));
  return { made, trashed };
}
const taskIds = (editor: Editor) =>
  allRows(editor.state.doc).flatMap(({ node }) => (node.type.name === "taskItem" ? [node.attrs.taskId] : []));

describe("moving", () => {
  it.each<[string, { html: string; direction: "up" | "down"; texts: string[]; after: string[] }]>([
    [
      "a paragraph past a list's item",
      { html: p("가") + ul(p("1"), p("2")), direction: "down", texts: ["가"], after: ["- 1", "가", "- 2"] },
    ],
    [
      "an item with what is under it",
      { html: ul(p("1") + ul(p("1-1")), p("2")), direction: "down", texts: ["1"], after: ["- 2", "- 1", "  - 1-1"] },
    ],
    [
      "several at once",
      { html: p("가") + p("나") + p("다"), direction: "up", texts: ["나", "다"], after: ["나", "다", "가"] },
    ],
    [
      "the first one under an item out of it",
      { html: ul(p("1") + ul(p("1-1"), p("1-2"))), direction: "up", texts: ["1-1"], after: ["- 1-1", "- 1", "  - 1-2"] },
    ],
    [
      "the last one under an item out of it",
      { html: ul(p("1") + ul(p("1-1"))) + p("끝"), direction: "down", texts: ["1-1"], after: ["- 1", "- 1-1", "끝"] },
    ],
    [
      "an item, the numbers staying in order",
      { html: ol(p("가"), p("나"), p("다")), direction: "up", texts: ["다"], after: ["1. 가", "2. 다", "3. 나"] },
    ],
    [
      "an item out of a numbered list's top",
      { html: p("위") + ol(p("가"), p("나")), direction: "up", texts: ["가"], after: ["1. 가", "위", "1. 나"] },
    ],
    [
      "a 태스크 past a bullet, both as they are",
      { html: ul(p("가")) + tasks(task("빵")), direction: "up", texts: ["빵"], after: ["[ ] 빵", "- 가"] },
    ],
    ["a table", { html: TABLE + p("가"), direction: "up", texts: ["가"], after: ["가", "<table>"] }],
  ])("moves %s, and undo puts it back", (_, { html, direction, texts, after }) => {
    const editor = open(html);
    const before = editor.getJSON();
    expect(moveBlocks(editor, rows(editor, ...texts), direction)).toBe(true);
    expect(outline(editor)).toEqual(after);
    editor.commands.undo();
    expect(editor.getJSON()).toEqual(before);
  });

  it("stops at both ends, above the empty last line", () => {
    const editor = open(p("가") + p("나"));
    expect(moveBlocks(editor, rows(editor, "가"), "up")).toBe(false);
    expect(moveBlocks(editor, rows(editor, "나"), "down")).toBe(false);
  });

  it("puts a list that was parted together again", () => {
    const editor = open(ol(p("가"), p("나"), p("다")) + p("글"));
    moveBlocks(editor, rows(editor, "글"), "up");
    expect(outline(editor)).toEqual(["1. 가", "2. 나", "글", "3. 다"]);
    moveBlocks(editor, rows(editor, "글"), "down");
    expect(outline(editor)).toEqual(["1. 가", "2. 나", "3. 다", "글"]);
    expect(editor.state.doc.childCount).toBeLessThanOrEqual(3);
  });

  it("puts no 태스크 inside its own 상세, at another checkbox of it", () => {
    const editor = open(tasks(task("빵", { id: "t1" }), task("빵 둘", { id: "t1" }, p("통밀"))));
    const before = editor.getJSON();
    const { doc } = editor.state;
    expect(moveBlocksTo(editor, rows(editor, "빵"), gapAfter(doc, row(editor, "통밀")))).toBe(false);
    expect(editor.getJSON()).toEqual(before);
  });

  it("keeps the cursor where it was in the text", () => {
    const editor = open(p("가나다") + p("라"));
    editor.commands.setTextSelection(3);
    moveBlocks(editor, pickedRows(editor.state), "down");
    editor.commands.insertContent("|");
    expect(outline(editor)).toEqual(["라", "가나|다"]);
  });

  it("loses nothing wherever it is moved, undone after another device's change as well", () => {
    // The same numbers each run, so that a failure can be looked into.
    let seed = 44;
    const pick = (count: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % count;
    };
    const html =
      p("가") +
      ol(p("나") + ul(p("다") + p("라"), p("마")), p("바")) +
      tasks(task("사", { id: "t1" }, p("아")), task("자", { id: "t2" })) +
      TABLE +
      ul(p("차")) +
      `<blockquote>${p("카")}</blockquote>`;
    const words = ({ state: { doc } }: Editor) => [...doc.textContent].sort().join("");
    let moves = 0;
    const editor = open(html);
    for (let round = 0; round < 400; round++) {
      const { doc } = editor.state;
      const all = allRows(doc);
      const from = all[pick(all.length)];
      const to = all[pick(all.length)];
      const gap = pick(2) ? gapBefore(doc, to) : gapAfter(doc, to);
      if (!canMove(doc, [from], gap)) {
        continue;
      }
      const before = editor.getJSON();
      expect(moveBlocksTo(editor, [from], gap)).toBe(true);
      editor.state.doc.check();
      expect(words(editor).replace(/\+/gu, "")).toBe([...doc.textContent].sort().join("").replace(/\+/gu, ""));
      moves += 1;
      if (pick(2)) {
        continue;
      }
      const isUndoneAtOnce = pick(2) !== 0;
      const moved = words(editor);
      if (!isUndoneAtOnce) {
        const line = allRows(editor.state.doc).find(({ node }) => node.isTextblock || node.firstChild?.isTextblock)!;
        editor.view.dispatch(
          editor.state.tr.insertText("+", line.pos + (line.node.isTextblock ? 1 : 2)).setMeta("addToHistory", false),
        );
      }
      editor.commands.undo();
      editor.state.doc.check();
      const [left, expected] = isUndoneAtOnce
        ? [editor.getJSON(), before]
        : [words(editor), Array.from(`+${moved}`).sort().join("")];
      expect(left).toEqual(expected);
    }
    expect(moves).toBeGreaterThan(150);
  });
});

describe("turning into another kind", () => {
  it.each<[string, BlockKind, string, string[]]>([
    ["본문", "heading2", p("가"), ["## 가"]],
    ["본문", "orderedList", p("가"), ["1. 가"]],
    ["본문", "plainCheckbox", p("가"), ["( ) 가"]],
    ["본문", "blockquote", p("가"), ["> 가"]],
    ["본문", "codeBlock", p("가"), ["`가`"]],
    ["제목", "bulletList", "<h1>가</h1>", ["- 가"]],
    ["코드", "paragraph", "<pre><code>가</code></pre>", ["가"]],
    ["인용", "paragraph", `<blockquote>${p("가")}</blockquote>`, ["가"]],
    ["ticked 체크박스", "bulletList", box("가", true), ["- 가"]],
    ["ticked 체크박스", "task", box("가", true), ["[x] 가"]],
  ])("turns %s into %s, and undo puts it back", (_, kind, html, after) => {
    const editor = open(html);
    withTasks(editor);
    const before = editor.getJSON();
    convertBlocks(editor, rows(editor, "가"), kind, []);
    expect(outline(editor)).toEqual(after);
    editor.commands.undo();
    expect(editor.getJSON()).toEqual(before);
  });

  it("keeps what is under an item, and the numbers after it", () => {
    const editor = open(ol(p("가"), p("나") + ul(p("나-1")), p("다")));
    convertBlocks(editor, rows(editor, "나"), "paragraph", []);
    expect(outline(editor)).toEqual(["1. 가", "나", "- 나-1", "3. 다"]);
  });

  it("puts several in one list, quote or code", () => {
    for (const [kind, after] of [
      ["orderedList", ["1. 가", "2. 나"]],
      ["blockquote", ["> 가", "> 나"]],
      ["codeBlock", ["`가\n나`"]],
    ] as const) {
      const editor = open(p("가") + p("나"));
      convertBlocks(editor, rows(editor, "가", "나"), kind, []);
      expect(outline(editor)).toEqual(after);
    }
  });

  it("offers only what loses nothing", () => {
    const kinds = (html: string) => {
      const editor = open(html);
      return actionsFor(editor.state, rowsIn(editor.state.doc, null).slice(0, 1));
    };
    expect(kinds(p("가")).kinds.has("codeBlock")).toBe(true);
    expect(kinds(p('<a href="https://example.com">가</a>')).kinds.has("codeBlock")).toBe(false);
    expect(kinds(ul(p("가") + ul(p("나")))).kinds.has("codeBlock")).toBe(false);
    expect(kinds(p(link("가"))).kinds.has("codeBlock")).toBe(true);
    expect(kinds(p('<a href="https://example.com">가</a>')).kinds.has("task")).toBe(false);
    expect(kinds(TABLE).kinds.size).toBe(0);
    expect(kinds(IMAGE).kinds.size).toBe(0);
    expect(kinds("<h2>가</h2>").kind).toBe("heading2");
  });

  it("sends the 태스크 to the 휴지통, undo brings it back and redo sends it again", () => {
    const editor = open(tasks(task("빵", { id: "t1" })));
    const { trashed } = withTasks(editor);
    convertBlocks(editor, rows(editor, "빵"), "paragraph", [{ _id: "t1" } as TrashedTask]);
    expect([outline(editor), ...trashed]).toEqual([["빵"], "t1"]);
    editor.commands.undo();
    expect([outline(editor), trashed.size, taskIds(editor)]).toEqual([["[ ] 빵"], 0, ["t1"]]);
    editor.commands.redo();
    expect([outline(editor), ...trashed]).toEqual([["빵"], "t1"]);
  });

  it("makes the 태스크 at once, undo throws it away and redo brings the same one", () => {
    const editor = open(box("빵"));
    const { made, trashed } = withTasks(editor);
    convertBlocks(editor, rows(editor, "빵"), "task", []);
    expect([made, taskIds(editor), trashed.size]).toEqual([["빵"], ["new1"], 0]);
    editor.commands.undo();
    expect([outline(editor), ...trashed]).toEqual([["( ) 빵"], "new1"]);
    editor.commands.redo();
    expect([made, taskIds(editor), trashed.size]).toEqual([["빵"], ["new1"], 0]);
  });
});

/** Puts `text` in at the end of the line that says `line`, or at its start, as a body saved elsewhere does. */
function remote(editor: Editor, line: string, text: string, side: "start" | "end" = "end"): void {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at < 0 && node.isTextblock && node.textContent === line) {
      at = side === "end" ? pos + 1 + node.content.size : pos + 1;
    }
  });
  editor.view.dispatch(editor.state.tr.insertText(text, at).setMeta("addToHistory", false));
}

describe("undo after another device's change", () => {
  it.each<BlockKind>(["heading1", "bulletList", "orderedList", "plainCheckbox", "blockquote", "codeBlock", "task"])(
    "keeps what was written there in what is now %s",
    (kind) => {
      const editor = open(p("위") + p("가나") + p("아래"));
      withTasks(editor);
      convertBlocks(editor, rows(editor, "가나"), kind, []);
      remote(editor, "가나", " 원격");
      editor.commands.undo();
      expect(outline(editor)).toEqual(["위", "가나 원격", "아래"]);
      editor.commands.redo();
      editor.commands.undo();
      expect(outline(editor)).toEqual(["위", "가나 원격", "아래"]);
    },
  );

  it("changes nothing where it cannot tell the two apart", () => {
    const editor = open(p("가") + p("나"));
    convertBlocks(editor, rows(editor, "가", "나"), "codeBlock", []);
    remote(editor, "가\n나", "!");
    editor.commands.undo();
    expect(outline(editor)).toEqual(["`가\n나!`"]);
  });

  it("takes back what was typed before a move, and only that", () => {
    const editor = open(p("abcdef") + p("아래"));
    editor.view.dispatch(editor.state.tr.insertText("XYZ", 4));
    moveBlocks(editor, rows(editor, "abcXYZdef"), "down");
    remote(editor, "abcXYZdef", "12", "start");
    editor.commands.undo();
    expect(outline(editor)).toEqual(["12abcXYZdef", "아래"]);
    editor.commands.undo();
    expect(outline(editor)).toEqual(["12abcdef", "아래"]);
  });

  it("loses no letter of it, whatever was done before", () => {
    let seed = 7;
    const pick = (count: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % count;
    };
    for (let round = 0; round < 150; round++) {
      const editor = open(p("ab") + ol(p("cd") + ul(p("ef")), p("gh")) + tasks(task("ij", {}, p("kl"))) + ul(p("mn")));
      withTasks(editor);
      const typed: string[] = [];
      for (let step = 0; step < 8; step++) {
        const all = allRows(editor.state.doc).filter(({ node }) => node.textContent !== "");
        const one = all[pick(all.length)];
        const other = all[pick(all.length)];
        const what = pick(5);
        if (what === 0) {
          moveBlocksTo(editor, [one], gapBefore(editor.state.doc, other));
        } else if (what === 1) {
          convertBlocks(editor, [one], BLOCK_KINDS[pick(BLOCK_KINDS.length)], []);
        } else if (what === 2) {
          editor.commands.undo();
        } else if (what === 3) {
          editor.commands.redo();
        } else {
          const lines: number[] = [];
          editor.state.doc.descendants((node, pos) => {
            if (node.isTextblock) {
              lines.push(pos + 1 + pick(node.content.size + 1));
            }
          });
          const letter = String(step);
          typed.push(letter);
          editor.view.dispatch(editor.state.tr.insertText(letter, lines[pick(lines.length)]).setMeta("addToHistory", false));
        }
        editor.state.doc.check();
        const letters = editor.state.doc.textBetween(0, editor.state.doc.content.size).replace(/\n/gu, "");
        expect([...letters].sort().join("")).toBe([...typed, ..."abcdefghijklmn".split("")].sort().join(""));
      }
    }
  });
});

describe("a file being uploaded", () => {
  it.each(["moved", "turned into another kind"])("goes in where its line is, when that is %s", async (how) => {
    let finish!: (id: string) => void;
    const upload = (file: File) => ({
      file,
      id: new Promise<string>((resolve) => {
        finish = resolve;
      }),
      end: () => {},
    });
    const editor = openEditor({
      extensions: [...noteExtensions({ attachments: { upload } }), BlockMenu],
      content: p("가") + p("나") + p(""),
    });
    editor.commands.setTextSelection(2);
    editor.commands.uploadFiles([new File(["x"], "표.pdf")]);
    if (how === "moved") {
      moveBlocks(editor, rows(editor, "가"), "down");
    } else {
      convertBlocks(editor, rows(editor, "가"), "heading1", []);
    }
    finish("a1");
    await vi.waitFor(() => expect(editor.getHTML()).toContain('data-attachment-id="a1"'));
    const at = editor.state.doc.children.map(({ type, textContent }) => (type.name === "attachment" ? "첨부" : textContent));
    expect(at.filter(Boolean)).toEqual(how === "moved" ? ["나", "가", "첨부"] : ["가", "첨부", "나"]);
  });
});

describe("turning an empty line into another kind", () => {
  it("keeps what another device wrote in it when undone", () => {
    const editor = open(p("가") + p("") + p("나"));
    convertBlocks(editor, [rowsIn(editor.state.doc, null)[1]], "bulletList", []);
    remote(editor, "", "원격");
    editor.commands.undo();
    expect(outline(editor)).toEqual(["가", "원격", "나"]);
  });
});

describe("copying, duplicating and deleting", () => {
  it("duplicates a 태스크 as a new one, not ticked, without its 하위 태스크", () => {
    const editor = open(tasks(task("빵", { id: "t1", done: true }, p("통밀"), tasks(task("우유", { id: "t2" })))));
    const { made, trashed } = withTasks(editor);
    duplicateBlocks(editor, rows(editor, "빵"));
    expect(outline(editor)).toEqual(["[x] 빵", "  통밀", "  [ ] 우유", "[ ] 빵", "  통밀"]);
    expect([made, taskIds(editor)]).toEqual([["빵"], ["t1", "t2", "new1"]]);
    editor.commands.undo();
    expect([taskIds(editor), ...trashed]).toEqual([["t1", "t2"], "new1"]);
  });

  it("puts what was copied below as the same 태스크", () => {
    const editor = open(tasks(task("빵", { id: "t1" })) + p("가"));
    const { made } = withTasks(editor);
    insertBelow(editor, rows(editor, "가"), blocksOf(editor.state.doc, rows(editor, "빵")));
    expect([outline(editor), taskIds(editor), made]).toEqual([["[ ] 빵", "가", "[ ] 빵"], ["t1", "t1"], []]);
  });

  it("deletes a 태스크's line and not the 태스크, and undo is one step", () => {
    const editor = open(p("가") + tasks(task("빵", { id: "t1" }, p("통밀"))) + p("나"));
    const { trashed } = withTasks(editor);
    editor.commands.insertContentAt(2, "나다");
    deleteBlocks(editor, rows(editor, "빵"));
    editor.commands.insertContent("라");
    expect([outline(editor), trashed.size]).toEqual([["가나다라", "나"], 0]);
    editor.commands.undo();
    editor.commands.undo();
    expect(outline(editor)).toEqual(["가나다", "[ ] 빵", "  통밀", "나"]);
  });

  it("leaves an empty line when all is deleted", () => {
    const editor = open(ul(p("가")));
    deleteBlocks(editor, rows(editor, "가"));
    expect(editor.state.doc.firstChild!.type.name).toBe("paragraph");
    expect(outline(editor)).toEqual([]);
  });

  it("joins the lists around what is deleted", () => {
    const editor = open(ul(p("가")) + IMAGE + ul(p("나")));
    deleteBlocks(editor, [rowsIn(editor.state.doc, null)[1]]);
    expect(outline(editor)).toEqual(["- 가", "- 나"]);
    expect(editor.state.doc.firstChild!.childCount).toBe(2);
  });
});

describe("the blocks the menu is for", () => {
  it("follow a change made elsewhere, and are let go of when that deletes them", () => {
    const editor = open(p("가") + p("나"));
    setTarget(editor, rangeOf(rows(editor, "나")));
    editor.view.dispatch(editor.state.tr.insert(0, editor.schema.nodes.paragraph.create(null, editor.schema.text("위"))));
    expect(targetRows(editor.state)!.map((one) => one.node.textContent)).toEqual(["나"]);
    const { pos, node } = row(editor, "나");
    editor.view.dispatch(editor.state.tr.delete(pos, pos + node.nodeSize));
    expect(targetRows(editor.state)).toBeNull();
  });

  it("are let go of when written over, rather than taken for others", () => {
    const editor = open(p("가") + p("나") + p("다"));
    setTarget(editor, rangeOf(rows(editor, "다")));
    adoptDoc(editor, open(p("가") + p("나 고침") + p("다 고침") + p("라")).getJSON() as DocNode);
    expect(targetRows(editor.state)).toBeNull();
  });

  it("are kept when only their attributes, or another line, change", () => {
    const editor = open(p("가") + tasks(task("빵", { id: "t1" })));
    setTarget(editor, rangeOf(rows(editor, "빵")));
    const { pos, node } = row(editor, "빵");
    editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, checked: true }));
    adoptDoc(editor, open(p("가 고침") + tasks(task("빵", { id: "t1", done: true }))).getJSON() as DocNode);
    expect(targetRows(editor.state)!.map((one) => one.node.textContent)).toEqual(["빵"]);
  });

  it("changes nothing in an editor that is locked, nor makes a 태스크", () => {
    const editor = open(box("빵"));
    const makeTask = vi.fn(() => null);
    editor.storage.blockMenu.makeTask = makeTask;
    editor.setEditable(false);
    expect(convertBlocks(editor, rows(editor, "빵"), "task", [])).toBe(false);
    expect(makeTask).not.toHaveBeenCalled();
  });
});

/** Where the line that says `text` ends. */
const endOf = ({ state: { doc } }: Editor, text: string): number => {
  let end = 0;
  doc.descendants((node, pos) => {
    if (node.isTextblock && node.textContent === text) {
      end = pos + 1 + node.content.size;
    }
  });
  return end;
};
function press(editor: Editor, kind: BlockKind): void {
  const [key, ...held] = keysOf(kind)[0].split("-").reverse();
  editor.view.dom.dispatchEvent(
    new KeyboardEvent("keydown", {
      key,
      code: /\d/u.test(key) ? `Digit${key}` : `Key${key.toUpperCase()}`,
      keyCode: key.toUpperCase().charCodeAt(0),
      ctrlKey: true,
      altKey: held.includes("Alt"),
      shiftKey: held.includes("Shift"),
      bubbles: true,
      cancelable: true,
    }),
  );
}

describe("a shortcut pressed with the slash menu open", () => {
  const onKeyDown = () => false;
  /** With the cursor at the end of the line that says `text`, and the menu open there. */
  function openMenu(content: string, text: string) {
    const editor = openEditor({
      element: document.body.appendChild(document.createElement("div")),
      extensions: [
        ...noteExtensions(),
        BlockMenu,
        SlashMenuExtension.configure({ render: () => ({ onStart: noop, onUpdate: noop, onExit: noop, onKeyDown }) }),
      ],
      content: `${content}<p></p>`,
    });
    editor.storage.blockMenu.onConvert = (picked, kind) => convertBlocks(editor, picked, kind, []);
    editor.commands.setTextSelection(endOf(editor, text));
    expect(SLASH_MENU_KEY.getState(editor.state).active).toBe(true);
    return editor;
  }

  const places: [string, (line: string) => string][] = [
    ["the body", (line) => line],
    ["a 태스크's detail", (line) => tasks(task("장보기", { id: "t1" }, line))],
    ["a quote", (line) => `<blockquote>${line}</blockquote>`],
    ["a table's cell", (line) => `<table><tr><td>${line}</td></tr></table>`],
  ];
  describe.each(places)("in %s", (_, holding) => {
    // The menu finds nothing for the first, and a list for the second, which may be what was meant to be written all the same.
    it.each(BLOCK_KINDS.flatMap((kind) => ["/usr", "/list"].map((text) => [kind, text] as const)))(
      "%s turns the line into it as with no menu open, and keeps %s",
      (kind, text) => {
        const editor = openMenu(holding(p(text)), text);
        const before = editor.state.doc;
        const closed = openMenu(holding(p(text)), text);
        closeSlashMenu(closed);
        press(closed, kind);
        press(editor, kind);
        expect(editor.getJSON()).toEqual(closed.getJSON());
        expect(editor.state.doc.textContent).toBe(before.textContent);
        expect(kind === "paragraph" || !editor.state.doc.eq(before)).toBe(true);
        expect(SLASH_MENU_KEY.getState(editor.state).active).toBe(false);
      },
    );
  });

  const beside = (line: string) => p("앞") + line + p("뒤");
  const itemsOf = (tag: "ul" | "ol", ticked = "") =>
    `<${tag}>${["앞", "/", "뒤"].map((text) => `<li${ticked}>${p(text)}</li>`).join("")}</${tag}>`;
  const quote = (inner: string) => `<blockquote>${inner}</blockquote>`;
  const detail = (inner: string) => tasks(task("일", { id: "t1" }, inner));
  const cell = (inner: string) => `<table><tr><td>${inner}</td></tr></table>`;
  const underItem = `<ul><li>${p("가")}${beside(p("/"))}</li></ul>`;
  const boxes = itemsOf("ul", ' data-check="true"');
  const LINE = "paragraph";
  const [IN_QUOTE, IN_DETAIL, IN_CELL] = [
    `blockquote>${LINE}`,
    `taskList>taskItem>${LINE}`,
    `table>tableRow>tableCell>${LINE}`,
  ];
  /** Where the slash stands, and what the line is in once a shortcut is pressed that the menu there does not name. */
  const grid: [string, string, Partial<Record<BlockKind, string>>][] = [
    ["the body", beside(p("/")), { paragraph: LINE }],
    ["a heading", beside("<h1>/</h1>"), { paragraph: LINE, heading1: LINE }],
    ["a bullet", itemsOf("ul"), { paragraph: LINE, bulletList: LINE }],
    ["a number", itemsOf("ol"), { paragraph: LINE, orderedList: LINE }],
    ["a 체크박스", boxes, { paragraph: LINE, plainCheckbox: LINE }],
    // Code would lose the list.
    [
      "a bullet with a list under it",
      `<ul><li>${p("앞")}</li><li>${p("/")}${ul(p("아래"))}</li><li>${p("뒤")}</li></ul>`,
      { paragraph: LINE, bulletList: LINE, codeBlock: `bulletList>listItem>${LINE}` },
    ],
    // The 태스크 is not read yet, so what is in it is not known.
    [
      "a bullet with a 태스크 under it",
      `<ul><li>${p("앞")}</li><li>${p("/")}${tasks(task("빵", { id: "t2" }))}</li><li>${p("뒤")}</li></ul>`,
      Object.fromEntries(BLOCK_KINDS.map((kind) => [kind, `bulletList>listItem>${LINE}`])),
    ],
    ["a line under a bullet", underItem, { paragraph: `bulletList>listItem>${LINE}` }],
    ["a quote", quote(beside(p("/"))), { paragraph: LINE, blockquote: LINE }],
    ["a heading in a quote", quote(beside("<h1>/</h1>")), { paragraph: IN_QUOTE, heading1: IN_QUOTE, blockquote: LINE }],
    [
      "a bullet in a quote",
      quote(itemsOf("ul")),
      { paragraph: IN_QUOTE, bulletList: IN_QUOTE, blockquote: `bulletList>listItem>${LINE}` },
    ],
    // It cannot leave the quote without the item it is under.
    [
      "a line under a bullet in a quote",
      quote(underItem),
      { paragraph: `blockquote>bulletList>listItem>${LINE}`, blockquote: `blockquote>bulletList>listItem>${LINE}` },
    ],
    ["a 태스크's detail", detail(beside(p("/"))), { paragraph: IN_DETAIL }],
    ["a bullet in a detail", detail(itemsOf("ul")), { paragraph: IN_DETAIL, bulletList: IN_DETAIL }],
    ["a quote in a detail", detail(quote(beside(p("/")))), { paragraph: IN_DETAIL, blockquote: IN_DETAIL }],
    ["a table's cell", cell(beside(p("/"))), { paragraph: IN_CELL }],
    ["a bullet in a cell", cell(itemsOf("ul")), { paragraph: IN_CELL, bulletList: IN_CELL }],
    ["a number in a cell", cell(itemsOf("ol")), { paragraph: IN_CELL, orderedList: IN_CELL }],
    ["a 체크박스 in a cell", cell(boxes), { paragraph: IN_CELL, plainCheckbox: IN_CELL }],
    ["a quote in a cell", cell(quote(beside(p("/")))), { paragraph: IN_CELL, blockquote: IN_CELL }],
  ];
  const nameOf = ({ type, attrs }: ProseMirrorNode): string => {
    if (type.name === "heading") {
      return `heading${attrs.level}`;
    }
    return type.name === "listItem" && attrs.checked !== null ? "checkbox" : type.name;
  };
  /** The line that says `text` and all it is in, from the outside in. */
  const placeOf = (editor: Editor, text: string): string => {
    const $pos = editor.state.doc.resolve(endOf(editor, text));
    return Array.from({ length: $pos.depth }, (_, depth) => nameOf($pos.node(depth + 1))).join(">");
  };
  /** What the innermost of those are once the line is of a kind. */
  const MADE: Record<BlockKind, string> = {
    paragraph: LINE,
    heading1: "heading1",
    heading2: "heading2",
    heading3: "heading3",
    bulletList: `bulletList>listItem>${LINE}`,
    orderedList: `orderedList>listItem>${LINE}`,
    plainCheckbox: `bulletList>checkbox>${LINE}`,
    task: `taskList>taskItem>${LINE}`,
    blockquote: `blockquote>${LINE}`,
    codeBlock: "codeBlock",
  };
  const choose = (editor: Editor, kind: BlockKind) => {
    const { from } = editor.state.selection;
    const range = { from: from - 1, to: from };
    if (kind === "task") {
      editor.commands.deleteRange(range);
      insertCheckbox(editor, { title: "" });
    } else if (kind !== "paragraph") {
      insertSimpleBlock(editor, range, kind);
    }
  };
  const stateOf = ({ state }: Editor) => ({ doc: state.doc.toJSON(), selection: state.selection.toJSON() });

  describe.each(grid)("on %s between two lines", (_, html, unnamed) => {
    const named = BLOCK_KINDS.filter((kind) => kind !== "paragraph" && unnamed[kind] === undefined);

    it("names in the menu all but those", () => {
      const { state } = openMenu(html, "/");
      expect(BLOCK_KINDS.filter((kind) => kind !== "paragraph" && canPut(state, kind))).toEqual(named);
    });

    it.each(named)("%s does what the menu does", (kind) => {
      const [editor, menu] = [openMenu(html, "/"), openMenu(html, "/")];
      press(editor, kind);
      choose(menu, kind);
      expect(stateOf(editor)).toEqual(stateOf(menu));
    });

    it.each(BLOCK_KINDS)("%s changes that line alone, keeps the cursor in it and is undone at once", (kind) => {
      const editor = openMenu(html, "/");
      const before = stateOf(editor);
      const around = ["앞", "뒤"].map((line) => placeOf(editor, line));
      const text = editor.state.doc.textContent;
      press(editor, kind);
      const after = stateOf(editor);
      editor.commands.insertContent("여기");
      expect(editor.state.doc.textContent).toBe(text.replace("/", "여기"));
      expect(["앞", "뒤"].map((line) => placeOf(editor, line))).toEqual(around);
      expect(placeOf(editor, "여기")).toMatch(new RegExp(unnamed[kind] ? `^${unnamed[kind]}$` : `${MADE[kind]}$`, "u"));
      editor.commands.undo();
      expect(stateOf(editor)).toEqual(after);
      editor.commands.undo();
      expect(stateOf(editor)).toEqual(before);
    });

    it.each(BLOCK_KINDS)("%s does the same in the menu opened without a slash", (kind) => {
      const [editor, plus] = [openMenu(html, "/"), openMenu(html, "/")];
      plus.commands.deleteRange({ from: plus.state.selection.from - 1, to: plus.state.selection.from });
      openSlashMenu(plus);
      press(editor, kind);
      press(plus, kind);
      expect(stateOf(plus)).toEqual(stateOf(editor));
    });
  });

  it("goes on counting in a quote parted around a number", () => {
    const editor = openMenu(quote(itemsOf("ol")), "/");
    press(editor, "blockquote");
    const lists = editor.state.doc.children.slice(0, 3).map((node) => node.firstChild!);
    expect(lists.map(({ attrs }) => attrs.start ?? null)).toEqual([1, null, 3]);
    expect(editor.state.doc.child(1).attrs.start).toBe(2);
  });

  it.each(["앞", "뒤"])("leaves no empty quote where the line has only %s beside it", (text) => {
    const editor = openMenu(quote(text === "앞" ? p("앞") + p("/") : p("/") + p("뒤")), "/");
    press(editor, "blockquote");
    const types = ["blockquote", "paragraph"];
    expect(editor.state.doc.children.slice(0, 2).map(({ type }) => type.name)).toEqual(
      text === "앞" ? types : types.reverse(),
    );
    expect(editor.state.doc.childCount).toBe(3);
  });

  const undoPlaces: [string, (line: string) => string][] = [
    ...places,
    ["a list", (line) => `<ul><li>${p("앞")}</li><li>${line}</li><li>${p("뒤")}</li></ul>`],
    ["a list in a cell", (line) => `<table><tr><td><ol><li>${p("앞")}</li><li>${line}</li></ol></td></tr></table>`],
  ];
  it.each(undoPlaces.flatMap(([where, holding]) => BLOCK_KINDS.map((kind) => [kind, where, holding] as const)))(
    "%s in %s is undone at once, back to the slash just typed",
    (kind, _, holding) => {
      const editor = openMenu(holding(p("/")), "/");
      const { from } = editor.state.selection;
      editor.view.dispatch(editor.state.tr.delete(from - 1, from));
      editor.view.dispatch(editor.state.tr.insertText("/"));
      const before = editor.state.doc;
      const plain = openMenu(holding(p("/")), "/");
      plain.commands.deleteRange({ from: from - 1, to: from });
      openSlashMenu(plain);
      press(plain, kind);
      press(editor, kind);
      const after = plain.getJSON();
      expect(editor.getJSON()).toEqual(after);
      editor.commands.undo();
      expect(editor.getJSON()).toEqual(before.toJSON());
      editor.commands.redo();
      expect(editor.getJSON()).toEqual(after);
    },
  );

  it("takes out the slash alone that opened it", () => {
    const editor = openMenu(p("/"), "/");
    press(editor, "heading1");
    expect(outline(editor)).toEqual(["# "]);
  });

  it("keeps a slash whose menu was closed", () => {
    const editor = openMenu(p("/"), "/");
    closeSlashMenu(editor);
    press(editor, "heading1");
    expect(outline(editor)).toEqual(["# /"]);
  });
});

describe("a shortcut in a table's cell", () => {
  const openCell = (content: string) => open(`<table><tr><td>${content}</td></tr></table>`);
  /** The titles of the 태스크, each after those of what it is under. */
  const titles = (editor: Editor): string[] => {
    const found: string[] = [];
    const look = (node: ProseMirrorNode, path: string) => {
      for (const child of node.children) {
        const isTask = child.type.name === "taskItem" && child.attrs.taskId !== null;
        const here = isTask ? `${path}/${child.attrs.taskId} ${child.firstChild!.textContent}` : path;
        if (isTask) {
          found.push(here);
        }
        look(child, here);
      }
    };
    look(editor.state.doc, "");
    return found;
  };

  const CELL = p("앞") + tasks(task("장보기", { id: "t1" }, p("상세"), tasks(task("두부", { id: "t2" }))));
  it.each(BLOCK_KINDS.flatMap((kind) => ["장보기", "상세", "두부"].map((line) => [kind, line] as const)))(
    "%s pressed at %s keeps the 태스크, their titles and their places",
    (kind, line) => {
      const editor = openCell(CELL);
      editor.commands.setTextSelection(endOf(editor, line));
      press(editor, kind);
      expect(titles(editor)).toEqual(["/t1 장보기", "/t1 장보기/t2 두부"]);
    },
  );

  it.each(BLOCK_KINDS)("%s pressed with a line and a 태스크 picked keeps the 태스크", (kind) => {
    const editor = openCell(p("앞") + tasks(task("장보기", { id: "t1" })));
    editor.commands.setTextSelection({ from: endOf(editor, "앞") - 1, to: endOf(editor, "장보기") });
    press(editor, kind);
    expect(titles(editor)).toEqual(["/t1 장보기"]);
  });

  it.each<[BlockKind, string]>([
    ["paragraph", "paragraph"],
    ["heading1", "heading"],
    ["heading3", "heading"],
    ["bulletList", "bulletList"],
    ["orderedList", "orderedList"],
    ["plainCheckbox", "bulletList"],
    ["task", "taskList"],
    ["blockquote", "blockquote"],
    ["codeBlock", "codeBlock"],
  ])("%s turns a line of text into it", (kind, type) => {
    const editor = openCell(p("글"));
    editor.commands.setTextSelection(endOf(editor, "글"));
    press(editor, kind);
    const cell = editor.state.doc.firstChild!.firstChild!.firstChild!;
    expect(cell.firstChild!.type.name).toBe(type);
    expect(cell.textContent).toBe("글");
  });

  it("makes a 체크박스 of a line in a quote, in the quote", () => {
    const editor = openCell(`<blockquote>${p("앞")}${p("글")}</blockquote>`);
    editor.commands.setTextSelection(endOf(editor, "글"));
    press(editor, "plainCheckbox");
    const cell = editor.state.doc.firstChild!.firstChild!.firstChild!;
    expect(cell.children.map(({ type }) => type.name)).toEqual(["blockquote"]);
    expect(cell.firstChild!.children.map(({ type }) => type.name)).toEqual(["paragraph", "bulletList"]);
    expect(cell.firstChild!.lastChild!.firstChild!.attrs.checked).toBe(false);
  });

  const cellOf = (editor: Editor) => editor.state.doc.firstChild!.firstChild!.firstChild!;
  const NUMBERS = `<ol start="3">${["가", "나", "다"].map((text) => `<li>${p(text)}${p(`${text} 아래`)}</li>`).join("")}</ol>`;
  it.each(["가", "나", "다"])("makes the 체크박스 the menu would of %s in a list of numbers", (text) => {
    const editor = openCell(NUMBERS);
    editor.commands.setTextSelection(endOf(editor, text));
    press(editor, "plainCheckbox");
    const expected = open(NUMBERS);
    convertBlocks(expected, rows(expected, text), "plainCheckbox", []);
    expect(cellOf(editor).children.map((node) => node.toJSON())).toEqual(
      expected.state.doc.children.slice(0, cellOf(editor).childCount).map((node) => node.toJSON()),
    );
    expect(editor.state.selection.$from.parent.textContent).toBe(text);
    expect(editor.state.selection.$from.parentOffset).toBe(text.length);
  });

  it.each(["bulletList", "orderedList"] as const)("%s leaves no box on what was a 체크박스", (kind) => {
    const editor = openCell(box("글", true));
    editor.commands.setTextSelection(endOf(editor, "글"));
    press(editor, kind);
    expect(cellOf(editor).children.map(({ type }) => type.name)).toEqual([kind]);
    expect(cellOf(editor).firstChild!.firstChild!.attrs.checked).toBeNull();
  });

  it.each<[BlockKind, string, boolean | null]>([
    ["bulletList", ul(...["가", "나", "다"].map(p)).replaceAll("<li>", '<li data-check="true">'), null],
    ["orderedList", ul(...["가", "나", "다"].map(p)).replaceAll("<li>", '<li data-check="true">'), null],
    ["orderedList", ul(...["가", "나", "다"].map(p)).replace(/<li>(?!.*<li>)/u, '<li data-check="true">'), null],
    ["plainCheckbox", ol(...["가", "나", "다"].map(p)), false],
  ])("%s turns all the items picked into it, and they stay picked", (kind, list, checked) => {
    const editor = openCell(list);
    editor.commands.setTextSelection({ from: endOf(editor, "가"), to: endOf(editor, "다") });
    press(editor, kind);
    const [made, ...others] = cellOf(editor).children;
    expect(others).toEqual([]);
    expect(made.type.name).toBe(kind === "orderedList" ? "orderedList" : "bulletList");
    expect(made.children.map(({ textContent, attrs }) => [textContent, attrs.checked])).toEqual(
      ["가", "나", "다"].map((text) => [text, checked]),
    );
    const { from, to } = editor.state.selection;
    expect([from, to]).toEqual([endOf(editor, "가"), endOf(editor, "다")]);
  });
});
