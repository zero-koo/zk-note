/**
 * The rules for keeping checkboxes and 태스크 in step (ADR-0012), on
 * documents parsed by the real extension set. The editor screen's tests
 * cover the same rules end to end; these pin the cases that are hard to
 * reach there.
 */
import { describe, expect, it } from "vitest";
import type { Id } from "../../../../convex/_generated/dataModel.js";
import type { Status } from "../../../../convex/taskStatus.ts";
import { noteExtensions } from "../extensions.ts";
import { detailCodec } from "../task-detail.ts";
import { type Agreed, checkboxes, type FrozenBy, type KnownTask, planTaskSync } from "../task-sync.ts";
import { openEditor } from "./editor.ts";
import * as h from "./html.ts";

type Answer = { title: string; done: boolean; status?: Status; detail?: string | null; frozen?: FrozenBy } | null;
const known = (entries: Record<string, Answer>) =>
  new Map<string, KnownTask>(
    Object.entries(entries).map(([id, answer]) => {
      if (answer === null) {
        return [id, null];
      }
      const { done, ...task } = answer;
      return [id, { id: id as Id<"tasks">, status: done ? "done" : "todo", detail: "", frozen: null, ...task }];
    }),
  );
const load = (html: string) => openEditor({ extensions: noteExtensions(), content: html });
/** A 노트 of one checkbox for the 태스크 `id`, and the blocks under it. */
const one = (title: string, id: string, done = false, ...under: string[]) => h.tasks(h.task(title, { id, done }, ...under));
/**
 * The checkboxes of a 노트 written as `html`. Read from storage they are
 * unfilled; `filled` stands for a 노트 that has shown its 태스크 already.
 */
const boxes = (html: string, filled = false) => {
  const editor = load(html);
  return checkboxes(editor.state.doc, detailCodec(editor).write).map((c) => ({ ...c, filled }));
};
/** Without `agreed` the 노트 has just opened; with it, it has shown its 태스크. */
const plan = (html: string, tasks: Record<string, Answer>, agreed: Record<string, Agreed> = {}) =>
  planTaskSync(boxes(html, Object.keys(agreed).length > 0), known(tasks), new Map(Object.entries(agreed)));
/** A detail as stored: one paragraph of text, or the blocks `html` holds. */
const d = (html: string) => {
  const editor = load(html.startsWith("<") ? html : `<p>${html}</p>`);
  return detailCodec(editor).write(editor.state.doc.content);
};

/** This 노트 last saw and showed 장보기, not done. */
const settled = (title = "장보기", done = false, detail = ""): Record<string, Agreed> => ({
  a: { server: { title, done, detail }, doc: { title, done, detail }, status: done ? "done" : "todo" },
});
const task = (title: string, done = false, detail: string | null = "") => ({ a: { title, done, detail } });
/** Two checkboxes for the 태스크 a, each as [title, done]. */
const two = (first: [string, boolean], second: [string, boolean]) =>
  h.tasks(h.task(first[0], { id: "a", done: first[1] }), h.task(second[0], { id: "a", done: second[1] }));

describe("planTaskSync", () => {
  it("waits for the backend before deciding anything about an id", () => {
    expect(plan(one("장보기", "a"), {}).steps).toEqual([]);
  });

  it("makes a new 태스크 for an id that is not one of the 소유자's", () => {
    const { steps } = plan(one("남의 할일", "theirs", true), { theirs: null });
    expect(steps).toEqual([
      { kind: "create", positions: [expect.any(Number)], title: "남의 할일", done: true, detail: "" },
      { kind: "fill", pos: expect.any(Number) },
    ]);
  });

  it("shows the 태스크 over a stale snapshot when the 노트 opens", () => {
    const { steps } = plan(one("옛 제목", "a"), task("새 제목", true));
    expect(steps).toEqual([
      { kind: "check", pos: expect.any(Number), checked: true },
      { kind: "retitle", pos: expect.any(Number), title: "새 제목" },
      { kind: "fill", pos: expect.any(Number) },
    ]);
  });

  it("sends an edit made here and shows it in every copy", () => {
    const { steps } = plan(two(["장보기", false], ["장보기 목록", false]), task("장보기"), settled());
    expect(steps).toEqual([
      { kind: "rename", taskId: "a", from: "장보기", title: "장보기 목록" },
      { kind: "retitle", pos: expect.any(Number), title: "장보기 목록" },
    ]);
  });

  it("shows a rename made elsewhere in every copy", () => {
    const { steps } = plan(two(["장보기", false], ["장보기", false]), task("우유"), settled());
    expect(steps.map((s) => s.kind)).toEqual(["retitle", "retitle"]);
  });

  it("keeps the edit being typed here over a rename made elsewhere at the same time", () => {
    const { steps } = plan(one("장보기 목록", "a"), task("우유"), settled());
    expect(steps).toEqual([{ kind: "rename", taskId: "a", from: "장보기", title: "장보기 목록" }]);
  });

  it("does not undo its own edit while the 태스크 has not caught up", () => {
    // Sent 장보기 목록 and ticked; the backend still answers the old values.
    const sent = {
      a: {
        server: { title: "장보기", done: false, detail: "" },
        doc: { title: "장보기 목록", done: true, detail: "" },
        status: "done" as const,
      },
    };
    const { steps } = plan(one("장보기 목록", "a", true), task("장보기"), sent);
    expect(steps).toEqual([]);
  });

  it("ticks every copy and the 태스크 when one copy is ticked", () => {
    const { steps } = plan(two(["장보기", false], ["장보기", true]), task("장보기"), settled());
    expect(steps).toEqual([
      { kind: "setStatus", taskId: "a", from: "todo", to: "done" },
      { kind: "check", pos: expect.any(Number), checked: true },
    ]);
  });

  it("sends the status an undo brought the toggled checkbox back to, and 할 일 for one unticked by hand", () => {
    const items = boxes(one("장보기", "a"), true);
    const unticked = (restored?: ReadonlyMap<number, Status>) =>
      planTaskSync(items, known(task("장보기", true)), new Map(Object.entries(settled("장보기", true))), restored).steps;
    expect(unticked(new Map([[items[0].pos, "in_review"]]))).toEqual([
      { kind: "setStatus", taskId: "a", from: "done", to: "in_review" },
    ]);
    expect(unticked()).toEqual([{ kind: "setStatus", taskId: "a", from: "done", to: "todo" }]);
  });

  it("ticks every copy when the 태스크 is ticked elsewhere", () => {
    const { steps } = plan(two(["장보기", false], ["장보기", false]), task("장보기", true), settled());
    expect(steps.map((s) => s.kind)).toEqual(["check", "check"]);
  });

  it("leaves a line being retyped empty, and does not clear the title", () => {
    expect(plan(one("", "a"), task("장보기"), settled()).steps).toEqual([]);
  });

  it("makes one 태스크 for all copies of an id that is not the 소유자's", () => {
    const { steps } = plan(two(["남의 할일", false], ["남의 할일", false]), { a: null });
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
    const { steps } = plan(one("", "a"), task("장보기", true, d("메모")));
    expect(steps).toEqual([
      { kind: "check", pos: expect.any(Number), checked: true },
      { kind: "retitle", pos: expect.any(Number), title: "장보기" },
      { kind: "redetail", pos: expect.any(Number), detail: d("메모") },
      { kind: "fill", pos: expect.any(Number) },
    ]);
  });

  it("does not take an unfilled copy for an edit, and fills it", () => {
    const items = [...boxes(one("장보기", "a", true), true), ...boxes(one("", "a"), false).map((c) => ({ ...c, pos: 100 }))];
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
  const withDetail = (detail: string) => one("장보기", "a", false, `<p>${detail}</p>`);

  it("sends detail written here and shows it in every copy", () => {
    const html = h.tasks(h.task("장보기", { id: "a" }, "<p>메모</p>"), h.task("장보기", { id: "a" }));
    const { steps } = plan(html, task("장보기"), settled());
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

describe("planTaskSync, a 태스크 in the 휴지통 (ADR-0017)", () => {
  const trashed = (title: string, done = false, detail: string | null = "") => ({
    a: { title, done, detail, frozen: "deleted" as const },
  });

  it("sends nothing and takes back a title, a tick and detail changed here", () => {
    const html = h.tasks(h.task("장보기 목록", { id: "a", done: true }, "<p>메모</p>"), h.task("장보기", { id: "a" }));
    const { steps } = plan(html, trashed("장보기"), settled());
    expect(steps).toEqual([
      { kind: "check", pos: expect.any(Number), checked: false },
      { kind: "retitle", pos: expect.any(Number), title: "장보기" },
      { kind: "redetail", pos: expect.any(Number), detail: "" },
    ]);
  });

  it("writes the title back into an emptied line", () => {
    expect(plan(one("", "a"), trashed("장보기"), settled()).steps).toEqual([
      { kind: "retitle", pos: expect.any(Number), title: "장보기" },
    ]);
  });

  it("shows the 태스크 when the 노트 opens, and keeps the 노트's detail without sending it when it never had one", () => {
    const { steps } = plan(one("", "a", false, "<p>예전 메모</p>"), trashed("장보기", true, null));
    expect(steps).toEqual([
      { kind: "check", pos: expect.any(Number), checked: true },
      { kind: "retitle", pos: expect.any(Number), title: "장보기" },
      { kind: "fill", pos: expect.any(Number) },
    ]);
  });

  it("syncs as usual once restored, without sending what was typed while it was in the 휴지통", () => {
    const deleted = plan(one("장보기 목록", "a"), trashed("장보기"), settled());

    const restored = planTaskSync(boxes(one("장보기 목록", "a"), true), known(task("장보기")), deleted.agreed);
    expect(restored.steps).toEqual([{ kind: "retitle", pos: expect.any(Number), title: "장보기" }]);

    const edited = planTaskSync(boxes(one("우유", "a"), true), known(task("장보기")), restored.agreed);
    expect(edited.steps).toEqual([{ kind: "rename", taskId: "a", from: "장보기", title: "우유" }]);
  });
});

describe("planTaskSync, a 태스크 whose detail this app does not know all of (ADR-0034)", () => {
  const unknown = (detail: string) => ({ a: { title: "장보기", done: false, detail, frozen: "unknown" as const } });

  it("sends the detail written before that came, once, and nothing written after", () => {
    const html = one("장보기", "a", false, "<p>치던 글</p>");
    const first = plan(html, unknown(d("새 글")), settled());
    expect(first.steps).toEqual([{ kind: "setDetail", taskId: "a", detail: d("치던 글") }]);

    const next = planTaskSync(boxes(html, true), known(unknown(d("새 글"))), first.agreed);
    expect(next.steps).toEqual([{ kind: "redetail", pos: expect.any(Number), detail: d("새 글") }]);
  });
});

describe("checkboxes", () => {
  it("reads a line's title as plain text, keeping a 노트 link as its name", () => {
    const [box] = boxes(one(`<strong>급한</strong> ${h.link("회의록")} 정리`, "a"));
    expect(box.title).toBe("급한 [[회의록]] 정리");
    expect(box.plain).toBe(false);
  });

  it("reads a checkbox under another as its own 태스크 and as part of its parent's detail", () => {
    const [parent, child] = boxes(one("부모", "p", false, one("자식", "c")));
    // The detail holds the child only as a reference.
    expect(parent.detail).toBe(d(one("", "c")));
    expect(child).toMatchObject({ taskId: "c", title: "자식" });
  });

  it("leaves out a checkbox inside the detail of its own 태스크", () => {
    const found = boxes(one("나", "a", false, h.tasks(h.task("또 나", { id: "a" }), h.task("자식", { id: "c" }))));
    expect(found.map((c) => c.title)).toEqual(["나", "자식"]);
  });
});

describe("planTaskSync, plain titles", () => {
  it("rewrites a formatted line as plain text even when its words match the title", () => {
    const { steps } = plan(one("<strong>장보기</strong>", "a"), task("장보기"), settled());
    expect(steps).toEqual([{ kind: "retitle", pos: expect.any(Number), title: "장보기" }]);
  });
});

describe("checkbox ids", () => {
  it("are not handed to the new item when Enter splits a checkbox", () => {
    const editor = load(one("장보기", "a"));
    let end = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.isText) {
        end = pos + node.nodeSize;
      }
    });
    editor.chain().setTextSelection(end).splitListItem("taskItem").insertContent("새 할일").run();

    expect(checkboxes(editor.state.doc, () => "").map((c) => [c.taskId, c.title])).toEqual([
      ["a", "장보기"],
      [null, "새 할일"],
    ]);
  });
});
