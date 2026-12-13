/**
 * The rules for keeping checkboxes and 태스크 in step (ADR-0012), on
 * documents parsed by the real extension set. The editor screen's tests
 * cover the same rules end to end; these pin the cases that are hard to
 * reach there.
 */
import { describe, it, expect } from "vitest";
import { checkboxes, planTaskSync, type Agreed, type KnownTask } from "../task-sync";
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
  agreed: Record<string, Agreed> = {},
) => planTaskSync(checkboxes(load(markdown).state.doc), known(tasks), new Map(Object.entries(agreed)));

const kinds = (steps: { kind: string }[]) => steps.map((s) => s.kind);

describe("planTaskSync", () => {
  it("waits for the backend before deciding anything about an id", () => {
    expect(plan("- [ ] 장보기 <!-- task:a -->", {}).steps).toEqual([]);
  });

  it("makes a new 태스크 for an id that is not one of the 소유자's", () => {
    const { steps } = plan("- [x] 남의 할일 <!-- task:theirs -->", { theirs: null });
    expect(steps).toEqual([
      { kind: "create", positions: [expect.any(Number)], title: "남의 할일", done: true },
    ]);
  });

  it("takes agreement reached on both sides as the new agreement", () => {
    const { steps, agreed } = plan(
      "- [ ] 장보기 <!-- task:a -->",
      { a: { title: "장보기", done: false } },
      { a: { done: true, text: "장보기" } },
    );
    expect(steps).toEqual([]);
    expect(agreed.get("a")?.done).toBe(false);
  });

  it("puts the checkbox back when a toggle never reached the 태스크", () => {
    // Agreed on done after sending it, but the 태스크 still says not done.
    const { steps } = plan(
      "- [x] 장보기 <!-- task:a -->",
      { a: { title: "장보기", done: false } },
      { a: { done: true, text: "장보기" } },
    );
    expect(steps).toEqual([{ kind: "check", pos: expect.any(Number), checked: false }]);
  });

  it("does not clear a 태스크's title when its checkbox text is emptied", () => {
    expect(plan("- [ ] <!-- task:a -->", { a: { title: "장보기", done: false } }).steps).toEqual([]);
  });
});

describe("planTaskSync with copies of a checkbox", () => {
  const twoCopies = (first: string, second: string) =>
    `- ${first} <!-- task:a -->\n- ${second} <!-- task:a -->`;
  const settled: Record<string, Agreed> = { a: { done: false, text: "장보기" } };

  it("shows one 태스크 in every copy, making nothing new", () => {
    const { steps } = plan(twoCopies("[ ] 장보기", "[ ] 장보기"), { a: { title: "장보기", done: false } });
    expect(steps).toEqual([]);
  });

  it("ticks every copy and the 태스크 when one copy is ticked", () => {
    const { steps, agreed } = plan(
      twoCopies("[ ] 장보기", "[x] 장보기"),
      { a: { title: "장보기", done: false } },
      settled,
    );
    expect(steps).toEqual([
      { kind: "setDone", taskId: "a", done: true },
      { kind: "check", pos: expect.any(Number), checked: true },
    ]);
    expect(agreed.get("a")?.done).toBe(true);
  });

  it("ticks every copy when the 태스크 is ticked elsewhere", () => {
    const { steps } = plan(
      twoCopies("[ ] 장보기", "[ ] 장보기"),
      { a: { title: "장보기", done: true } },
      settled,
    );
    expect(kinds(steps)).toEqual(["check", "check"]);
  });

  it("takes the title from the first copy when its text changes", () => {
    const { steps } = plan(
      twoCopies("[ ] 장보기 목록", "[ ] 장보기"),
      { a: { title: "장보기", done: false } },
      settled,
    );
    expect(steps).toEqual([{ kind: "rename", taskId: "a", title: "장보기 목록" }]);
  });

  it("leaves the title alone when only a later copy's text changes", () => {
    const { steps } = plan(
      twoCopies("[ ] 장보기", "[ ] 장보기 메모"),
      { a: { title: "장보기", done: false } },
      settled,
    );
    expect(steps).toEqual([]);
  });

  it("does not undo a rename made from another 노트 whose text differs", () => {
    // This 노트 still says 장보기; another 노트 renamed the 태스크 since.
    const { steps } = plan("- [ ] 장보기 <!-- task:a -->", { a: { title: "우유" , done: false } }, settled);
    expect(steps).toEqual([]);
  });

  it("makes one 태스크 for all copies of an id that is not the 소유자's", () => {
    const { steps } = plan(twoCopies("[ ] 남의 할일", "[ ] 남의 할일"), { a: null });
    expect(steps).toEqual([
      { kind: "create", positions: [expect.any(Number), expect.any(Number)], title: "남의 할일", done: false },
    ]);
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
