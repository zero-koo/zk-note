/** Putting a 템플릿 in an editor, and writing one (ADR-0046). */
import { describe, expect, it } from "vitest";
import type { DocNode } from "../../../../convex/noteDoc.ts";
import { noteExtensions } from "../extensions.ts";
import { insertTemplate, isBlank, TemplatePaste } from "../template.ts";
import { openEditor } from "./editor.ts";

const editorOf = (content: string) => openEditor({ extensions: noteExtensions(), content });
const TEMPLATE: DocNode = {
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "{{날짜}} 회의", highlight: "yellow" }] },
    {
      type: "taskList",
      content: [
        {
          type: "taskItem",
          attrs: { checked: false, taskId: null },
          content: [{ type: "paragraph", content: [{ type: "text", text: "{{요일}} 준비" }] }],
        },
      ],
    },
  ],
};

describe("a 템플릿 put in a 노트", () => {
  it("fills a blank one with the day's date, its checkboxes ready to be 태스크, and undo takes it back whole", () => {
    const editor = editorOf("<p></p><p></p>");
    insertTemplate(editor, TEMPLATE, "2026-12-25");
    expect(editor.getText()).toMatch(/^2026-12-25 회의\s+금요일 준비\s*$/u);
    expect(editor.getHTML()).toContain('data-highlight="yellow"');
    const items: unknown[] = [];
    editor.state.doc.descendants(({ type, attrs }) => void (type.name === "taskItem" && items.push(attrs)));
    // One that `waits` would be made a 태스크 only once the server has been asked.
    expect(items).toMatchObject([{ taskId: null, waits: false }]);

    editor.commands.undo();
    expect(isBlank(editor.state.doc)).toBe(true);
  });

  it.each([
    ["text", "<p>내 글</p>"],
    ["a checkbox yet to show its 태스크", '<ul data-type="taskList"><li data-type="taskItem" data-task-id="t1"></li></ul>'],
    ["an 첨부", '<div data-attachment-id="a1"></div>'],
  ])("changes nothing in one with %s", (_, html) => {
    const editor = editorOf(html);
    const before = editor.getJSON();
    insertTemplate(editor, TEMPLATE, "2026-12-25");
    expect(editor.getJSON()).toEqual(before);
  });

  it("changes nothing in one that is locked", () => {
    const editor = editorOf("");
    editor.setEditable(false);
    insertTemplate(editor, TEMPLATE, "2026-12-25");
    expect(isBlank(editor.state.doc)).toBe(true);
  });
});

it("a 템플릿 takes what is pasted without its 태스크 and 첨부", () => {
  const editor = openEditor({ extensions: [...noteExtensions(), TemplatePaste], content: "" });
  editor.view.pasteHTML(
    '<ul data-type="taskList"><li data-type="taskItem" data-task-id="t1"><p>장보기</p></li></ul><div data-attachment-id="a1"></div><p>끝</p>',
  );
  const json = JSON.stringify(editor.getJSON());
  expect(editor.getText()).toMatch(/장보기\s+끝/u);
  expect(json).not.toContain("t1");
  expect(json).not.toContain('"attachment"');
});
