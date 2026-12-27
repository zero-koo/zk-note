/** What a 빠른 캡처 becomes, in a stored body and in an open editor (ADR-0045). */
import { describe, expect, it } from "vitest";
import { captureOf, dueSourceIn, isTooLong, paragraphsOf, putAtEnd, taskOf, titleIn, withAtEnd } from "../captured.ts";
import { openEditor } from "../editor/__tests__/editor.ts";
import { noteExtensions } from "../editor/extensions.ts";

const p = (text?: string) => (text ? { type: "paragraph", content: [{ type: "text", text }] } : { type: "paragraph" });
const doc = (...content: object[]) => ({ type: "doc", content }) as ReturnType<typeof withAtEnd>;

it("is a paragraph for each line, less the empty ones around it", () => {
  expect(paragraphsOf("\n우유\n\n빵\n")).toEqual([p("우유"), p(), p("빵")]);
});

it("is a 태스크 named by its first line, with the rest in its 상세", () => {
  expect(taskOf(" 장보기 ")).toEqual({ title: "장보기" });
  expect(taskOf("장보기\n\n우유\n빵")).toEqual({ title: "장보기", detail: JSON.stringify([p("우유"), p("빵")]) });
});

it("is a 태스크 with all of a first line too long for a title in its 상세", () => {
  const line = `${"가".repeat(199)}😀 끝`;
  const { title, detail } = taskOf(`${line}\n빵`);
  expect(title).toBe(`${"가".repeat(199)}…`);
  expect(detail).toBe(JSON.stringify([p(line), p("빵")]));
});

it("says a 기한 only in what is the title of a 태스크", () => {
  expect(dueSourceIn("내일 장보기\n모레", "task")).toBe("내일 장보기");
  expect(dueSourceIn("내일 장보기", "daily")).toBeNull();
  expect(dueSourceIn(`내일 ${"가".repeat(200)}`, "task")).toBeNull();
});

it("is too long when it would fill most of a 노트", () => {
  expect(isTooLong("가".repeat(100_000))).toBe(false);
  expect(isTooLong("가".repeat(200_000))).toBe(true);
  expect(isTooLong("a\n".repeat(20_000))).toBe(true);
});

it("is kept without the 기한 its title said", () => {
  const due = { word: "내일", day: "내일", end: 2, title: "장보기", dueDate: "2026-12-28" };
  expect(captureOf("c1", { text: " 내일 장보기\n우유", to: "task", due })).toMatchObject({
    ...{ id: "c1", text: "장보기\n우유", to: "task", dueDate: "2026-12-28" },
  });
});

it("has its title in the first line that is not empty, and knows where", () => {
  expect(titleIn("내일 장보기\n모레")).toEqual({ title: "내일 장보기", from: 0 });
  expect(titleIn("\n  내일 장보기\n모레")).toEqual({ title: "내일 장보기", from: 3 });
  expect(titleIn("")).toEqual({ title: "", from: 0 });
});

describe("at the end of a 노트", () => {
  const rule = { type: "horizontalRule" };
  it.each([
    ["after its last line", doc(p("회의")), doc(p("회의"), p("우유"))],
    ["before the empty line it ends with", doc(p("회의"), p()), doc(p("회의"), p("우유"), p())],
    ["of an empty one", doc(p()), doc(p("우유"), p())],
    ["after what is no line", doc(rule), doc(rule, p("우유"))],
  ])("goes %s", (_, before, after) => {
    expect(withAtEnd(before, [p("우유")])).toEqual(after);
  });

  it("leaves the cursor, and undo, with what is typed there", () => {
    const editor = openEditor({ extensions: noteExtensions(), content: doc(p("회의"), p()) });
    editor.commands.setTextSelection(3);
    editor.commands.insertContent("록");
    const cursor = editor.state.selection.from;
    putAtEnd(editor, [p("우유")]);
    expect(editor.state.selection.from).toBe(cursor);
    expect(editor.getText({ blockSeparator: "|" })).toBe("회의록|우유|");
    editor.commands.undo();
    expect(editor.getText({ blockSeparator: "|" })).toBe("회의|우유|");
  });
});
