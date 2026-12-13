/**
 * A 노트 body stored as one ProseMirror JSON document (ADR-0014), through the
 * real 노트 extension set: a document saved and opened again is the same
 * document, and a body still in markdown moves over without losing anything.
 * A checkbox with an id is stored as a reference (ADR-0014): what it showed
 * is its 태스크's, so it is not part of what the 노트 keeps.
 *
 * Editors are built the way the editor screen builds one — content handed in
 * at creation — because that path, unlike `setContent`, runs no transaction
 * and so adds nothing of its own to the document.
 */
import { describe, it, expect } from "vitest";
import { Editor, type JSONContent } from "@tiptap/core";
import { CASES } from "./roundtrip-cases";
import { getMarkdown, noteExtensions, storedDoc } from "../extensions";
import { docLinkIds, docText, type DocNode } from "../../../../convex/noteDoc";

function open(content: string | JSONContent): Editor {
  return new Editor({ extensions: noteExtensions(), content });
}

/** What the editor screen saves, and what it opens the next time. */
function saveAndReopen(editor: Editor): Editor {
  return open(JSON.parse(storedDoc(editor)) as JSONContent);
}

function depth(node: unknown): number {
  if (Array.isArray(node)) return 1 + Math.max(0, ...node.map(depth));
  if (typeof node === "object" && node !== null) {
    return 1 + Math.max(0, ...Object.values(node).map(depth));
  }
  return 0;
}

const RICH = [
  "# 회의",
  "",
  "**굵게**, *기울임*, `코드`, ~~취소선~~",
  "",
  "- **1단**",
  "  - **2단**",
  "    - **3단**",
  "      - **4단**",
  "",
  "- [ ] 장보기 <!-- task:abc123 -->",
  "  - [x] 우유 <!-- task:def456 -->",
  "",
  "[[회의록]]<!-- note:a1 --> 와 [[손으로 쓴 링크]]",
  "",
  "![스크린샷](https://example.convex.cloud/storage/abc)",
  "",
  "| **항목** | 값 |",
  "| --- | --- |",
  "| 가 | 1 |",
].join("\n");

describe("본문 JSON 저장과 다시 열기", () => {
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

  it("needs a string: a list with bold text three levels deep is past Convex's nesting limit as an object", () => {
    const doc = open("- **1단**\n  - **2단**\n    - **3단**").getJSON();

    expect(depth(doc)).toBeGreaterThan(16);
  });
});

describe("태스크를 만드는 중이라는 표시", () => {
  it("is not stored, so a checkbox saved mid-create is made a 태스크 on the next open", () => {
    const editor = open("- [ ] 우유 사기");
    editor.commands.command(({ tr }) => {
      tr.setNodeMarkup(1, undefined, { ...tr.doc.nodeAt(1)!.attrs, pendingKey: "k1" });
      return true;
    });
    expect(editor.state.doc.nodeAt(1)?.attrs.pendingKey).toBe("k1");

    expect(storedDoc(editor)).not.toContain("pendingKey");
    expect(saveAndReopen(editor).state.doc.nodeAt(1)?.attrs.pendingKey).toBeNull();
  });
});

describe("마크다운 본문 이전 — ADR-0003 의 16 케이스", () => {
  it.each(CASES.map((c) => [c.name, c.markdown] as const))(
    "moves %s to a document without loss",
    (_name, markdown) => {
      const fromMarkdown = open(markdown);

      const moved = saveAndReopen(fromMarkdown);

      expect(storedDoc(moved)).toBe(storedDoc(fromMarkdown));
      if (!markdown.includes("<!-- task:")) {
        expect(moved.getJSON()).toEqual(fromMarkdown.getJSON());
        expect(getMarkdown(moved)).toBe(getMarkdown(fromMarkdown));
      }
    },
  );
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
});
