import { getSchema } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import type { DocNode } from "../../../../convex/noteDoc.ts";
import { noteExtensions } from "../extensions.ts";
import { previewDoc } from "../preview.ts";

const line = (text?: string): DocNode => ({ type: "paragraph", ...(text && { content: [{ type: "text", text }] }) });
const doc = (...content: DocNode[]): DocNode => ({ type: "doc", content });
const task = (taskId: string): DocNode => ({ type: "taskItem", attrs: { taskId }, content: [{ type: "paragraph" }] });
const schema = getSchema(noteExtensions());

/** What it shows, as text, having checked that the editor can open it. */
function shown(body: DocNode, tasks: Parameters<typeof previewDoc>[1] = new Map()): string[] {
  const preview = previewDoc(body, tasks);
  if (!preview) {
    return [];
  }
  const node = schema.nodeFromJSON(preview);
  node.check();
  const lines: string[] = [];
  node.descendants((child) => void (child.isTextblock && lines.push(child.textContent)));
  return lines;
}

describe("previewDoc", () => {
  it("has the first lines only, also of one long list", () => {
    const items = Array.from({ length: 30 }, (_, i): DocNode => ({ type: "listItem", content: [line(`${i + 1}`)] }));
    expect(shown(doc(line("머리"), { type: "bulletList", content: items }))).toEqual("머리,1,2,3,4,5,6,7".split(","));
  });

  it("leaves out empty lines and 첨부", () => {
    const image: DocNode = { type: "image", attrs: { src: "x" } };
    expect(shown(doc(line(), { type: "paragraph", content: [image] }, line("글")))).toEqual(["글"]);
  });

  it("shows each 태스크 by its title and leaves out one that is gone", () => {
    const body = doc({ type: "taskList", content: [task("a"), task("gone")] });
    expect(shown(body, new Map([["a", { title: "장보기", done: true }]]))).toEqual(["장보기"]);
    expect(shown(doc({ type: "taskList", content: [task("gone")] }))).toEqual([]);
  });

  it("leaves out 첨부 in a table's cells too, which stay", () => {
    const image: DocNode = { type: "paragraph", content: [{ type: "image", attrs: { src: "x" } }] };
    const cells = [image, { type: "attachment", attrs: { attachmentId: "a" } }, line("칸")];
    const row: DocNode = { type: "tableRow", content: cells.map((cell) => ({ type: "tableCell", content: [cell] })) };
    expect(shown(doc({ type: "table", content: [row] }))).toEqual(["", "", "칸"]);
  });

  it("keeps the rows of a table whole", () => {
    const row: DocNode = { type: "tableRow", content: [1, 2, 3].map(() => ({ type: "tableCell", content: [line("칸")] })) };
    expect(shown(doc({ type: "table", content: Array.from({ length: 20 }, () => row) }))).toHaveLength(8 * 3);
  });
});
