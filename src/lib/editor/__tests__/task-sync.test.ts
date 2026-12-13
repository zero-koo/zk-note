/**
 * The rules for keeping checkboxes and 태스크 in step (ADR-0012), on
 * documents parsed by the real extension set. The editor screen's tests
 * cover the same rules end to end; these pin the cases that are hard to
 * reach there.
 */
import { describe, it, expect } from "vitest";
import { checkboxes, planTaskSync, type Agreed, type KnownTask } from "../task-sync";
import { detailCodec } from "../task-detail";
import { getMarkdown } from "../extensions";
import { load } from "./roundtrip";
import type { Id } from "../../../../convex/_generated/dataModel";

type Answer = { title: string; done: boolean; detail?: string | null } | null;
const known = (entries: Record<string, Answer>) =>
  new Map<string, KnownTask>(
    Object.entries(entries).map(([id, t]) => [
      id,
      t && { id: id as Id<"tasks">, detail: "", ...t },
    ]),
  );
/**
 * The checkboxes of a 노트 written as markdown. Read from storage they are
 * unfilled; `filled` stands for a 노트 that has shown its 태스크 already.
 */
const boxes = (markdown: string, filled = false) => {
  const editor = load(markdown);
  return checkboxes(editor.state.doc, detailCodec(editor).write).map((c) => ({ ...c, filled }));
};
/** Without `agreed` the 노트 has just opened; with it, it has shown its 태스크. */
const plan = (
  markdown: string,
  tasks: Record<string, Answer>,
  agreed: Record<string, Agreed> = {},
) =>
  planTaskSync(
    boxes(markdown, Object.keys(agreed).length > 0),
    known(tasks),
    new Map(Object.entries(agreed)),
  );
/** A detail as stored, written as markdown. */
const d = (markdown: string) => {
  const editor = load(markdown);
  return detailCodec(editor).write(editor.state.doc.content);
};

const kinds = (steps: { kind: string }[]) => steps.map((s) => s.kind);

/** This 노트 last saw and showed 장보기, not done. */
const settled = (title = "장보기", done = false, detail = ""): Record<string, Agreed> => ({
  a: { server: { title, done, detail }, doc: { title, done, detail } },
});
const task = (title: string, done = false, detail: string | null = "") => ({ a: { title, done, detail } });
const two = (first: string, second: string) =>
  `- ${first} <!-- task:a -->\n- ${second} <!-- task:a -->`;

describe("planTaskSync", () => {
  it("waits for the backend before deciding anything about an id", () => {
    expect(plan("- [ ] 장보기 <!-- task:a -->", {}).steps).toEqual([]);
  });

  it("makes a new 태스크 for an id that is not one of the 소유자's", () => {
    const { steps } = plan("- [x] 남의 할일 <!-- task:theirs -->", { theirs: null });
    expect(steps).toEqual([
      { kind: "create", positions: [expect.any(Number)], title: "남의 할일", done: true, detail: "" },
      { kind: "fill", pos: expect.any(Number) },
    ]);
  });

  it("shows the 태스크 over a stale snapshot when the 노트 opens", () => {
    const { steps } = plan("- [ ] 옛 제목 <!-- task:a -->", task("새 제목", true));
    expect(steps).toEqual([
      { kind: "check", pos: expect.any(Number), checked: true },
      { kind: "retitle", pos: expect.any(Number), title: "새 제목" },
      { kind: "fill", pos: expect.any(Number) },
    ]);
  });

  it("sends an edit made here and shows it in every copy", () => {
    const { steps } = plan(two("[ ] 장보기", "[ ] 장보기 목록"), task("장보기"), settled());
    expect(steps).toEqual([
      { kind: "rename", taskId: "a", title: "장보기 목록" },
      { kind: "retitle", pos: expect.any(Number), title: "장보기 목록" },
    ]);
  });

  it("shows a rename made elsewhere in every copy", () => {
    const { steps } = plan(two("[ ] 장보기", "[ ] 장보기"), task("우유"), settled());
    expect(steps.map((s) => s.kind)).toEqual(["retitle", "retitle"]);
  });

  it("keeps the edit being typed here over a rename made elsewhere at the same time", () => {
    const { steps } = plan("- [ ] 장보기 목록 <!-- task:a -->", task("우유"), settled());
    expect(steps).toEqual([{ kind: "rename", taskId: "a", title: "장보기 목록" }]);
  });

  it("does not undo its own edit while the 태스크 has not caught up", () => {
    // Sent 장보기 목록 and ticked; the backend still answers the old values.
    const sent = {
      a: {
        server: { title: "장보기", done: false, detail: "" },
        doc: { title: "장보기 목록", done: true, detail: "" },
      },
    };
    const { steps } = plan("- [x] 장보기 목록 <!-- task:a -->", task("장보기"), sent);
    expect(steps).toEqual([]);
  });

  it("ticks every copy and the 태스크 when one copy is ticked", () => {
    const { steps } = plan(two("[ ] 장보기", "[x] 장보기"), task("장보기"), settled());
    expect(steps).toEqual([
      { kind: "setDone", taskId: "a", done: true },
      { kind: "check", pos: expect.any(Number), checked: true },
    ]);
  });

  it("ticks every copy when the 태스크 is ticked elsewhere", () => {
    const { steps } = plan(two("[ ] 장보기", "[ ] 장보기"), task("장보기", true), settled());
    expect(steps.map((s) => s.kind)).toEqual(["check", "check"]);
  });

  it("leaves a line being retyped empty, and does not clear the title", () => {
    expect(plan("- [ ] <!-- task:a -->", task("장보기"), settled()).steps).toEqual([]);
  });

  it("makes one 태스크 for all copies of an id that is not the 소유자's", () => {
    const { steps } = plan(two("[ ] 남의 할일", "[ ] 남의 할일"), { a: null });
    expect(steps).toEqual([
      {
        kind: "create",
        positions: [expect.any(Number), expect.any(Number)],
        title: "남의 할일",
        done: false,
        detail: "",
      },
      { kind: "fill", pos: expect.any(Number) },
      { kind: "fill", pos: expect.any(Number) },
    ]);
  });

  it("fills a checkbox read from storage with its 태스크", () => {
    const { steps } = plan("- [ ] <!-- task:a -->", task("장보기", true, d("메모")));
    expect(steps).toEqual([
      { kind: "check", pos: expect.any(Number), checked: true },
      { kind: "retitle", pos: expect.any(Number), title: "장보기" },
      { kind: "redetail", pos: expect.any(Number), detail: d("메모") },
      { kind: "fill", pos: expect.any(Number) },
    ]);
  });

  it("does not take an unfilled copy for an edit, and fills it", () => {
    const items = [
      ...boxes("- [x] 장보기 <!-- task:a -->", true),
      ...boxes("- [ ] <!-- task:a -->", false).map((c) => ({ ...c, pos: 100 })),
    ];
    const agreed = new Map(Object.entries(settled("장보기", true)));
    const { steps } = planTaskSync(items, known(task("장보기", true)), agreed);
    expect(steps).toEqual([
      { kind: "check", pos: 100, checked: true },
      { kind: "retitle", pos: 100, title: "장보기" },
      { kind: "fill", pos: 100 },
    ]);
  });
});

describe("planTaskSync, the detail under a checkbox", () => {
  const withDetail = (detail: string, first = "[ ] 장보기") =>
    `- ${first} <!-- task:a -->\n\n  ${detail}`;

  it("sends detail written here and shows it in every copy", () => {
    const md = `${withDetail("메모")}\n- [ ] 장보기 <!-- task:a -->`;
    const { steps } = plan(md, task("장보기"), settled());
    expect(steps).toEqual([
      { kind: "setDetail", taskId: "a", detail: d("메모") },
      { kind: "redetail", pos: expect.any(Number), detail: d("메모") },
    ]);
  });

  it("shows detail changed elsewhere under every copy", () => {
    const { steps } = plan(
      withDetail("옛 메모"),
      task("장보기", false, d("새 메모")),
      settled("장보기", false, d("옛 메모")),
    );
    expect(steps).toEqual([{ kind: "redetail", pos: expect.any(Number), detail: d("새 메모") }]);
  });

  it("keeps what a 노트 had under a checkbox when the 태스크 has no detail yet", () => {
    const { steps } = plan(withDetail("예전 메모"), task("장보기", false, null));
    expect(steps).toEqual([
      { kind: "setDetail", taskId: "a", detail: d("예전 메모") },
      { kind: "fill", pos: expect.any(Number) },
    ]);
  });

  it("shows the 태스크's detail over the 노트's when the 노트 opens", () => {
    const { steps } = plan(withDetail("예전 메모"), task("장보기", false, d("새 메모")));
    expect(steps).toEqual([
      { kind: "redetail", pos: expect.any(Number), detail: d("새 메모") },
      { kind: "fill", pos: expect.any(Number) },
    ]);
  });
});

describe("checkboxes", () => {
  it("reads a line's title as plain text, keeping a 노트 link as its name", () => {
    const [box] = boxes("- [ ] **급한** [[회의록]] 정리 <!-- task:a -->");
    expect(box.title).toBe("급한 [[회의록]] 정리");
    expect(box.plain).toBe(false);
  });

  it("reads a checkbox under another as its own 태스크 and as part of its parent's detail", () => {
    const [parent, child] = boxes("- [ ] 부모 <!-- task:p -->\n  - [ ] 자식 <!-- task:c -->");
    // The detail holds the child only as a reference.
    expect(parent.detail).toBe(d("- [ ] <!-- task:c -->"));
    expect(child).toMatchObject({ taskId: "c", title: "자식" });
  });

  it("leaves out a checkbox inside the detail of its own 태스크", () => {
    const found = boxes("- [ ] 나 <!-- task:a -->\n  - [ ] 또 나 <!-- task:a -->\n  - [ ] 자식 <!-- task:c -->");
    expect(found.map((c) => c.title)).toEqual(["나", "자식"]);
  });
});

describe("planTaskSync, plain titles", () => {
  it("rewrites a formatted line as plain text even when its words match the title", () => {
    const { steps } = plan("- [ ] **장보기** <!-- task:a -->", task("장보기"), settled());
    expect(steps).toEqual([{ kind: "retitle", pos: expect.any(Number), title: "장보기" }]);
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
