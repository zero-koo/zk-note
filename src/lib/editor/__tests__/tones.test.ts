/** Colors and 음영 as they are stored (ADR-0034), and bodies a newer app wrote with what this one does not know. */

import { getSchema } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import type { DocNode } from "../../../../convex/noteDoc.ts";
import { adoptDoc } from "../adopt-doc.ts";
import { noteExtensions, storedDoc } from "../extensions.ts";
import { linkAddress, setTone, toggleFormat } from "../format.ts";
import { toMarkdown } from "../markdown.ts";
import { detailCodec } from "../task-detail.ts";
import { fromStored } from "../tones.ts";
import { isKnown, knownPart } from "../unknown.ts";
import { openEditor } from "./editor.ts";

const p = (...content: DocNode[]): DocNode => ({ type: "paragraph", content });
const t = (text: string, more: Partial<DocNode> = {}): DocNode => ({ type: "text", text, ...more });
const doc = (...content: DocNode[]): DocNode => ({ type: "doc", content });
const open = (body: DocNode) => openEditor({ extensions: noteExtensions(), content: fromStored(body) });
const bold = [{ type: "bold" }];

const TONED = doc(
  p(t("빨강 ", { color: "red" }), t("굵은 빨강", { color: "red", marks: bold }), t(" 음영", { highlight: "yellow" }), {
    type: "wikiLink",
    attrs: { target: "회의", noteId: "n1" },
    color: "green",
  }),
);

/** Every type a stored document names, the marks' too. */
function types(node: DocNode): string[] {
  return [node.type, ...(node.marks ?? []).map(({ type }) => type), ...(node.content ?? []).flatMap(types)];
}

describe("색과 음영의 저장", () => {
  it("comes back as it was stored, with no type an app from before does not know", () => {
    const stored = JSON.parse(storedDoc(open(TONED))) as DocNode;

    expect(stored.content![0].content).toEqual(TONED.content![0].content);
    expect(new Set(types(stored))).toEqual(new Set(["doc", "paragraph", "text", "bold", "wikiLink"]));
  });

  it("keeps a name a newer app may have added", () => {
    const later = doc(p(t("하늘", { color: "sky" })));
    expect(JSON.parse(storedDoc(open(later))).content[0].content).toEqual(later.content![0].content);
  });

  it("is in a 상세 and in a body taken in from elsewhere too", () => {
    const editor = open(doc(p(t("전"))));
    const codec = detailCodec(editor);
    const detail = JSON.stringify(TONED.content);
    expect(JSON.parse(codec.write(codec.read(detail)))[0].content).toEqual(TONED.content![0].content);

    adoptDoc(editor, TONED);
    expect(JSON.parse(storedDoc(editor)).content[0].content).toEqual(TONED.content![0].content);
  });

  it("is copied and pasted within the app, and not taken from another page's marks", () => {
    const editor = open(TONED);
    editor.commands.setContent(editor.getHTML());
    expect(JSON.parse(storedDoc(editor)).content[0].content[0]).toEqual(t("빨강 ", { color: "red" }));

    editor.commands.setContent('<p><mark>표시</mark><span data-color="#f00">빨강</span></p>');
    expect(JSON.parse(storedDoc(editor)).content[0].content).toEqual([t("표시빨강")]);
  });

  it("is left out of markdown, bold text of two colors staying one", () => {
    const body = doc(
      p(t("가", { color: "red", marks: bold }), t("나", { highlight: "pink", marks: bold })),
      p(t("밑줄", { marks: [{ type: "underline" }] })),
    );
    expect(toMarkdown(body)).toBe("**가나**\n\n<u>밑줄</u>");
    expect(toMarkdown(open(body).getJSON())).toBe("**가나**\n\n<u>밑줄</u>");
  });
});

describe("고른 글의 모양 바꾸기", () => {
  it("passes over a checkbox's title and code, and is undone at once", () => {
    const editor = open(
      doc(
        p(t("앞")),
        { type: "taskList", content: [{ type: "taskItem", attrs: { taskId: null }, content: [p(t("제목")), p(t("상세"))] }] },
        { type: "codeBlock", content: [t("코드")] },
        p(t("뒤")),
      ),
    );
    const before = storedDoc(editor);
    editor.commands.selectAll();
    toggleFormat(editor, "bold");
    setTone(editor, "color", "red");

    const marked: string[] = [];
    editor.state.doc.descendants((node) => {
      if (node.isText && node.marks.length === 2) {
        marked.push(node.text!);
      }
    });
    expect(marked).toEqual(["앞", "상세", "뒤"]);

    setTone(editor, "color", null);
    toggleFormat(editor, "bold");
    expect(storedDoc(editor)).toBe(before);
  });

  it.each([
    ["example.com/a", "https://example.com/a"],
    ["localhost:3000", "https://localhost:3000"],
    ["http://a.kr", "http://a.kr"],
    ["mailto:a@b.kr", "mailto:a@b.kr"],
    ["javascript:alert(1)", null],
    ["두 단어", null],
    [" ", null],
  ])("takes %j as the address %j", (typed, address) => {
    expect(linkAddress(typed)).toBe(address);
  });
});

describe("모르는 것이 든 본문", () => {
  const schema = getSchema(noteExtensions());
  const NEWER = doc(
    { type: "callout", content: [p(t("알림 ", { marks: [{ type: "sparkle" }] }), { type: "emoji" })] },
    { type: "toggle", content: [t("접힌 글")] },
    { type: "chart" },
  );

  it("is told from one this app knows all of", () => {
    expect(isKnown(schema, TONED)).toBe(true);
    expect(isKnown(schema, NEWER)).toBe(false);
    expect(isKnown(schema, doc(p(t("가", { marks: [{ type: "sparkle" }] }))))).toBe(false);
  });

  it("is shown with all its text", () => {
    const shown = schema.nodeFromJSON(knownPart(schema, NEWER));
    shown.check();
    expect(shown.children.map(({ textContent }) => textContent)).toEqual([
      "알림 (이 버전에서 볼 수 없는 내용)",
      "접힌 글",
      "(이 버전에서 볼 수 없는 내용)",
    ]);
  });
});
