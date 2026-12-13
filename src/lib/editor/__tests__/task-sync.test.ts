/**
 * The rules for keeping checkboxes and 태스크 in step (ADR-0012), on
 * documents parsed by the real extension set. The editor screen's tests
 * cover the same rules end to end; these pin the cases that are hard to
 * reach there.
 */
import { describe, it, expect } from "vitest";
import { checkboxes, planTaskSync, type KnownTask } from "../task-sync";
import { getMarkdown } from "../extensions";
import { load } from "./roundtrip";
import type { Id } from "../../../../convex/_generated/dataModel";

type Answer = { title: string; done: boolean } | null;
const known = (entries: Record<string, Answer>) =>
  new Map<string, KnownTask>(
    Object.entries(entries).map(([id, t]) => [id, t && { id: id as Id<"tasks">, ...t }]),
  );
const plan = (
  markdown: string,
  tasks: Record<string, Answer>,
  agreed: Record<string, boolean> = {},
) => planTaskSync(checkboxes(load(markdown).state.doc), known(tasks), new Map(Object.entries(agreed)));

describe("planTaskSync", () => {
  it("waits for the backend before deciding anything about an id", () => {
    expect(plan("- [ ] 장보기 <!-- task:a -->", {}).steps).toEqual([]);
  });

  it("makes a new 태스크 for an id that is not one of the 소유자's", () => {
    const { steps } = plan("- [x] 남의 할일 <!-- task:theirs -->", { theirs: null });
    expect(steps).toEqual([{ kind: "create", pos: expect.any(Number), title: "남의 할일", done: true }]);
  });

  it("takes agreement reached on both sides as the new agreement", () => {
    const { steps, agreed } = plan(
      "- [ ] 장보기 <!-- task:a -->",
      { a: { title: "장보기", done: false } },
      { a: true },
    );
    expect(steps).toEqual([]);
    expect(agreed.get("a")).toBe(false);
  });

  it("puts the checkbox back when a toggle never reached the 태스크", () => {
    // Agreed on done after sending it, but the 태스크 still says not done.
    const { steps } = plan(
      "- [x] 장보기 <!-- task:a -->",
      { a: { title: "장보기", done: false } },
      { a: true },
    );
    expect(steps).toEqual([{ kind: "check", pos: expect.any(Number), checked: false }]);
  });

  it("does not clear a 태스크's title when its checkbox text is emptied", () => {
    expect(plan("- [ ] <!-- task:a -->", { a: { title: "장보기", done: false } }).steps).toEqual([]);
  });
});

describe("checkbox ids", () => {
  it("are not handed to the new item when Enter splits a checkbox", () => {
    const editor = load("- [ ] 장보기 <!-- task:a -->");
    let end = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.isText) end = pos + node.nodeSize;
    });
    editor.chain().setTextSelection(end).splitListItem("taskItem").insertContent("새 할일").run();

    const markdown = getMarkdown(editor);
    expect(markdown.match(/task:a/g)).toHaveLength(1);
    expect(markdown).toMatch(/- \[ \] 새 할일\s*$/);
  });
});
