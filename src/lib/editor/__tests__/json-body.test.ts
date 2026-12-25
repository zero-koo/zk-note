/**
 * A 노트 body stored as one ProseMirror JSON document (ADR-0014), through the
 * real 노트 extension set: a document saved and opened again is the same
 * document.
 * A checkbox with an id is stored as a reference (ADR-0014): what it showed
 * is its 태스크's, so it is not part of what the 노트 keeps.
 *
 * Editors are built the way the editor screen builds one — content handed in
 * at creation — because that path, unlike `setContent`, runs no transaction
 * and so adds nothing of its own to the document.
 */

import type { Editor, JSONContent } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { type DocNode, docLinkContexts, docLinkIds, docText } from "../../../../convex/noteDoc.ts";
import { noteExtensions, storedDoc } from "../extensions.ts";
import { openEditor } from "./editor.ts";
import { IMAGE, link, TABLE, task, tasks } from "./html.ts";

function open(content: string | JSONContent): Editor {
  return openEditor({ extensions: noteExtensions(), content });
}

/** What the editor screen saves, and what it opens the next time. */
function saveAndReopen(editor: Editor): Editor {
  return open(JSON.parse(storedDoc(editor)) as JSONContent);
}

function depth(node: unknown): number {
  if (Array.isArray(node)) {
    return 1 + Math.max(0, ...node.map(depth));
  }
  if (typeof node === "object" && node !== null) {
    return 1 + Math.max(0, ...Object.values(node).map(depth));
  }
  return 0;
}

const NESTED =
  "<ul><li><p><strong>1단</strong></p><ul><li><p><strong>2단</strong></p><ul><li><p><strong>3단</strong></p></li></ul></li></ul></li></ul>";

const RICH = [
  "<h1>회의</h1>",
  "<p><strong>굵게</strong>, <em>기울임</em>, <code>코드</code>, <s>취소선</s></p>",
  "<ul><li><p><strong>1단</strong></p><ul><li><p><strong>2단</strong></p><ul><li><p><strong>3단</strong></p><ul><li><p><strong>4단</strong></p></li></ul></li></ul></li></ul></li></ul>",
  tasks(task("장보기", { id: "abc123" }, tasks(task("우유", { id: "def456", done: true })))),
  `<p>${link("회의록", "a1")} 와 ${link("손으로 쓴 링크")}</p>`,
  IMAGE,
  TABLE.replace("<p>항목</p>", "<p><strong>항목</strong></p>"),
].join("");

describe("본문 JSON 저장과 다시 열기", () => {
  it("keeps headings of every level, those no menu makes too", () => {
    const headings = [1, 2, 3, 4, 5, 6].map((level) => `<h${level}>제목</h${level}>`).join("");
    expect(saveAndReopen(open(headings)).getHTML()).toContain(headings);
  });

  it("opens a saved 노트 as the same document: 서식, 표, 이미지, 노트 링크, 체크박스", () => {
    const editor = open(RICH);

    const reopened = saveAndReopen(editor);

    expect(storedDoc(reopened)).toBe(storedDoc(editor));
    const html = reopened.getHTML();
    expect(html).toContain("<strong>4단</strong>");
    expect(html).toContain('data-task-id="abc123"');
    expect(html).toContain('data-note-id="a1"');
    expect(html).toContain('src="https://example.convex.cloud/storage/abc"');
    expect(html).toContain("<table");
  });

  it("opens a body saved while the editor carried the Markdown extension, whose list attribute it drops", () => {
    const item = { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "가" }] }] };
    const editor = open({ type: "doc", content: [{ type: "bulletList", attrs: { tight: true }, content: [item] }] });

    const kept = { ...item, attrs: { checked: null } };
    expect(JSON.parse(storedDoc(editor))).toEqual({
      type: "doc",
      content: [{ type: "bulletList", content: [kept], knowsTones: true }],
    });
  });

  it("needs a string: a list with bold text three levels deep is past Convex's nesting limit as an object", () => {
    const doc = open(NESTED).getJSON();

    expect(depth(doc)).toBeGreaterThan(16);
  });
});

describe("태스크를 만드는 중이라는 표시", () => {
  it("is not stored, so a checkbox saved mid-create is made a 태스크 on the next open", () => {
    const editor = open(tasks(task("우유 사기")));
    editor.commands.command(({ tr }) => {
      tr.setNodeMarkup(1, undefined, { ...tr.doc.nodeAt(1)!.attrs, waits: true });
      return true;
    });
    expect(editor.state.doc.nodeAt(1)?.attrs.waits).toBe(true);

    expect(storedDoc(editor)).not.toContain("waits");
    expect(saveAndReopen(editor).state.doc.nodeAt(1)?.attrs.waits).toBe(false);
  });
});

describe("서버가 문서에서 뽑는 값", () => {
  it("reads the text and the link names a body search matches, and the linked ids", () => {
    const doc = open(RICH).getJSON() as DocNode;

    const text = docText(doc);

    expect(text).toContain("굵게, 기울임, 코드, 취소선");
    expect(text).toContain("4단");
    expect(text).toContain("장보기");
    expect(text).toContain(" 회의록 ");
    expect(text).toContain("손으로 쓴 링크");
    expect(text).toContain("항목");
    expect(docLinkIds(doc)).toEqual(["a1"]);
  });

  it("keeps the text around each linked 노트's first link, cut so the link stays in view", () => {
    const wiki = (target: string, noteId: string): DocNode => ({ type: "wikiLink", attrs: { target, noteId } });
    const doc: DocNode = {
      type: "doc",
      content: [
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [
                {
                  type: "paragraph",
                  content: [
                    { type: "text", text: `${"앞".repeat(50)} ` },
                    wiki("회의록", "a1"),
                    { type: "text", text: " 과 " },
                    wiki("장보기", "b2"),
                  ],
                },
              ],
            },
          ],
        },
        { type: "paragraph", content: [wiki("회의록", "a1"), { type: "text", text: " 두 번째" }] },
      ],
    };

    expect(Object.fromEntries(docLinkContexts(doc))).toEqual({
      a1: { before: `…${"앞".repeat(39)} `, after: " 과 장보기" },
      b2: { before: `${"앞".repeat(50)} 회의록 과 `.slice(-40).replace(/^/u, "…"), after: "" },
    });
  });
});
