/**
 * One 노트 as a `.md` file, from its body alone, against a stand-in for the
 * backend that answers as `tasks.lookup`, `notes.linkTargets` and
 * `attachments.get` do.
 */

import { getFunctionName } from "convex/server";
import { describe, expect, it } from "vitest";
import type { Id } from "../../../../convex/_generated/dataModel.js";
import { LIST_LIMIT } from "../../../../convex/limits.ts";
import type { DocNode } from "../../../../convex/noteDoc.ts";
import { NotMadeError } from "../../drafts/names.ts";
import type { Outbox } from "../../drafts/outbox.ts";
import type { Unsent } from "../../drafts/overlay.ts";
import { deviceSource, exportNote, fileStem, serverSource } from "../export-note.ts";

interface Backend {
  tasks?: Record<string, { title: string; status: string; detail?: string; deleted?: boolean }>;
  titles?: Record<string, string>;
  files?: Record<string, { fileName: string; mimeType: string; url: string }>;
}

function server({ tasks = {}, titles = {}, files = {} }: Backend) {
  return serverSource({
    query: async (asked: never, args: { taskIds: string[]; noteIds: string[]; attachmentId: string }) => {
      switch (getFunctionName(asked)) {
        case "tasks:lookup":
          return args.taskIds.slice(0, LIST_LIMIT).map((taskId) => ({ taskId, task: tasks[taskId] ?? null }));
        case "notes:linkTargets":
          return args.noteIds.slice(0, LIST_LIMIT).map((noteId) => ({ noteId, title: titles[noteId] ?? null }));
        case "attachments:get":
          return files[args.attachmentId] ?? null;
        default:
          throw new Error(`unexpected query ${getFunctionName(asked)}`);
      }
    },
  } as never);
}

const p = (...content: (string | DocNode)[]): DocNode => ({
  type: "paragraph",
  content: content.map((c) => (typeof c === "string" ? { type: "text", text: c } : c)),
});
/** A checkbox as a stored body holds it. */
const ref = (taskId: string): DocNode => ({ type: "taskItem", attrs: { taskId }, content: [{ type: "paragraph" }] });
const list = (...items: DocNode[]): DocNode => ({ type: "taskList", content: items });
const link = (target: string, noteId: string): DocNode => ({ type: "wikiLink", attrs: { target, noteId } });
const file = (attachmentId: string): DocNode => ({ type: "attachment", attrs: { attachmentId } });
const table = (cell: DocNode): DocNode => ({
  type: "table",
  content: [
    { type: "tableRow", content: [{ type: "tableHeader", content: [p("제목")] }] },
    { type: "tableRow", content: [{ type: "tableCell", content: [cell] }] },
  ],
});
const detail = (...blocks: DocNode[]) => JSON.stringify(blocks);

async function markdown(content: DocNode[], backend: Backend = {}): Promise<string> {
  return (await exportNote(server(backend), { title: "회의", doc: { type: "doc", content } })).markdown;
}

const FILES: Backend["files"] = {
  img: { fileName: "화면 [1].png", mimeType: "image/png", url: "https://files.example/img" },
  pdf: { fileName: "회의록.pdf", mimeType: "application/pdf", url: "https://files.example/pdf" },
};

describe("exportNote", () => {
  it("names the file after the 노트", async () => {
    const { fileName } = await exportNote(server({}), { title: "12/22 회의", doc: { type: "doc", content: [p("글")] } });
    expect(fileName).toBe("12 22 회의.md");
  });

  it("writes each 태스크 as it is now, one in the 휴지통 too", async () => {
    expect(
      await markdown([list(ref("a"), ref("b"), ref("c"))], {
        tasks: {
          a: { title: "이름 바뀐 일", status: "done" },
          b: { title: "안 하기로 한 일", status: "canceled" },
          c: { title: "버린 일", status: "in_progress", deleted: true },
        },
      }),
    ).toBe("- [x] 이름 바뀐 일\n\n- [x] 안 하기로 한 일\n\n- [ ] 버린 일\n");
  });

  it("writes details, and the 태스크, 링크 and 첨부 inside them", async () => {
    expect(
      await markdown([list(ref("a"))], {
        tasks: {
          a: { title: "상위", status: "todo", detail: detail(p("메모 ", link("옛 이름", "n1")), list(ref("b"))) },
          b: { title: "하위", status: "todo", detail: detail(list(ref("c")), file("pdf")) },
          c: { title: "손자", status: "done" },
        },
        titles: { n1: "새 이름" },
        files: FILES,
      }),
    ).toBe(
      [
        "- [ ] 상위",
        "",
        "  메모 [[새 이름]]",
        "",
        "  - [ ] 하위",
        "",
        "    - [x] 손자",
        "",
        "    [회의록.pdf](https://files.example/pdf)",
        "",
      ].join("\n"),
    );
  });

  it("ends when 태스크 hold each other", async () => {
    expect(
      await markdown([list(ref("a"))], {
        tasks: {
          a: { title: "가", status: "todo", detail: detail(list(ref("b"))) },
          b: { title: "나", status: "todo", detail: detail(list(ref("a"))) },
        },
      }),
    ).toBe("- [ ] 가\n\n  - [ ] 나\n\n    - [ ]\n");
  });

  it("leaves a purged 태스크 as an empty checkbox", async () => {
    expect(await markdown([list(ref("gone"))])).toBe("- [ ]\n");
  });

  it("writes every 태스크 and 링크 of a 노트 that holds more than one call answers", async () => {
    const ids = Array.from({ length: LIST_LIMIT + 5 }, (_, i) => `id${i}`);
    const text = await markdown([list(...ids.map(ref)), p(...ids.map((id) => link("옛 이름", id)))], {
      tasks: Object.fromEntries(ids.map((id) => [id, { title: `할 일 ${id}`, status: "todo" }])),
      titles: Object.fromEntries(ids.map((id) => [id, `노트 ${id}`])),
    });
    expect(text.match(/- \[ \] 할 일/gu)).toHaveLength(ids.length);
    expect(text).not.toContain("옛 이름");
  });

  it("names a linked 노트 by its current title, and a deleted one by its last", async () => {
    expect(
      await markdown([p(link("옛 이름", "n1"), " 와 ", link("지운 노트", "gone"))], { titles: { n1: "새 [이름]" } }),
    ).toBe("[[새 이름]] 와 [[지운 노트]]\n");
  });

  it("names a linked 노트 whose title was cleared by its last name", async () => {
    expect(await markdown([p(link("회의록", "n1"))], { titles: { n1: "" } })).toBe("[[회의록]]\n");
  });

  it("writes an image 첨부 as an image, another as a link, and says when one is gone", async () => {
    expect(await markdown([p("위"), file("img"), file("pdf"), file("gone"), p("아래")], { files: FILES })).toBe(
      [
        "위",
        "",
        "![화면 \\[1\\].png](https://files.example/img)",
        "",
        "[회의록.pdf](https://files.example/pdf)",
        "",
        "첨부를 찾을 수 없습니다",
        "",
        "아래",
        "",
      ].join("\n"),
    );
  });

  it("writes an 첨부 in a table cell", async () => {
    expect(await markdown([table(file("img"))], { files: FILES })).toBe(
      "| 제목 |\n| --- |\n| ![화면 \\[1\\].png](https://files.example/img) |\n",
    );
  });

  it("leaves no id anywhere, in an HTML table either", async () => {
    const all = [list(ref("TASKID")), p(link("노트", "NOTEID")), file("FILEID"), file("GONEID")];
    const text = await markdown([...all, table({ type: "blockquote", content: all })], {
      tasks: { TASKID: { title: "할 일", status: "done", detail: detail(...all.slice(1)) } },
      titles: { NOTEID: "노트" },
      files: { FILEID: FILES!.pdf },
    });
    expect(text).toContain("<table");
    expect(text).toContain("[x] 할 일");
    expect(text).not.toMatch(/TASKID|NOTEID|FILEID|GONEID|data-(?:task|note|attachment)|<!--/u);
  });

  it("fails when something cannot be looked up", async () => {
    const offline = serverSource({ query: () => Promise.reject(new Error("offline")) } as never);
    await expect(exportNote(offline, { title: "회의", doc: { type: "doc", content: [list(ref("a"))] } })).rejects.toThrow();
  });
});

describe("what the server has not made yet", () => {
  const LOCAL = "local-00000000-0000-4000-8000-000000000000";

  it.each([
    ["태스크", list(ref(LOCAL))],
    ["linked 노트", p(link("새 노트", LOCAL))],
    ["첨부", file(LOCAL)],
  ])("does not ask the server for a %s, nor write a hole for it", async (_, content) => {
    const doc: DocNode = { type: "doc", content: [content] };
    await expect(exportNote(server({}), { title: "회의", doc })).rejects.toThrow(NotMadeError);
  });

  it("names an 첨부 not uploaded yet, which has no address", async () => {
    const backend = { files: { a: { fileName: "사진.png", mimeType: "image/png", size: 1, url: "" } } };
    expect(await markdown([file("a")], backend as never)).toBe("사진.png (아직 올리지 않은 첨부)\n");
  });

  it("does not ask the server for the 노트 itself", async () => {
    await expect(server({}).note(LOCAL as Id<"notes">)).rejects.toThrow(NotMadeError);
  });
});

describe("exporting from what the device kept", () => {
  const NOTE = "note1" as Id<"notes">;
  const doc = (...content: DocNode[]) => JSON.stringify({ type: "doc", content });

  /** `kept` is by query, the newest answer first, each with what was asked. */
  function device(
    kept: Record<string, { args?: object; value: unknown }[]>,
    { body, title, details = {} }: { body?: string; title?: string; details?: Record<string, string> } = {},
  ) {
    const answers = (query: never) => kept[getFunctionName(query)] ?? [];
    return deviceSource(
      {
        get: (query, args) =>
          answers(query as never).find((answer) => JSON.stringify(answer.args) === JSON.stringify(args))?.value as never,
        all: (query) => answers(query as never).map(({ value }) => value) as never,
      },
      {
        body: () => (body === undefined ? undefined : ({ doc: body } as ReturnType<Outbox["body"]>)),
        unsent: () => ({ titles: new Map(title === undefined ? [] : [[NOTE, title]]) }) as unknown as Unsent,
        details: () => new Map(Object.entries(details).map(([id, written]) => [id, { doc: written }])) as never,
      },
    );
  }
  const stored = (...content: DocNode[]) => ({
    "notes:get": [{ args: { noteId: NOTE, withTrashed: true }, value: { title: "계획" } }],
    "notes:getBody": [{ args: { noteId: NOTE }, value: { version: 1, doc: doc(...content) } }],
  });
  const looked = (...tasks: [string, string, string?][]) => ({
    value: tasks.map(([taskId, title, saved]) => ({ taskId, task: { title, status: "todo", detail: saved } })),
  });
  const exported = async (source: ReturnType<typeof device>) => exportNote(source, await source.note(NOTE));

  it("writes the 노트 whole, by the newest answer that has each 태스크", async () => {
    const source = device({
      ...stored(list(ref("a"), ref("b")), file("pdf"), p(link("옛 이름", "n1"), " ", link("모르는 노트", "n2"))),
      "tasks:lookup": [looked(["a", "새 이름"]), looked(["a", "전 이름"], ["b", "둘째"])],
      "attachments:get": [{ args: { attachmentId: "pdf" }, value: FILES!.pdf }],
      "notes:linkTargets": [{ value: [{ noteId: "n1", title: "이름" }] }],
    });
    expect(await exported(source)).toEqual({
      fileName: "계획.md",
      markdown: "- [ ] 새 이름\n\n- [ ] 둘째\n\n[회의록.pdf](https://files.example/pdf)\n\n[[이름]] [[모르는 노트]]\n",
    });
  });

  it("goes by the answer to the 노트's own question before one only seen again since", async () => {
    const source = device({
      ...stored(list(ref("a"))),
      "tasks:lookup": [looked(["a", "옛 이름"], ["b", "둘째"]), { args: { taskIds: ["a"] }, ...looked(["a", "새 이름"]) }],
    });
    expect((await exported(source)).markdown).toBe("- [ ] 새 이름\n");
  });

  it("writes the edits not sent yet", async () => {
    const source = device(
      { ...stored(p("저장한 글")), "tasks:lookup": [looked(["a", "일", detail(p("옛 상세"))])] },
      { title: "고친 제목", body: doc(p("고친 글"), list(ref("a"))), details: { a: detail(p("고친 상세")) } },
    );
    expect(await exported(source)).toEqual({
      fileName: "고친 제목.md",
      markdown: "고친 글\n\n- [ ] 일\n\n  고친 상세\n",
    });
  });

  it.each([
    ["the 노트", {}],
    ["its body", { "notes:get": stored()["notes:get"] }],
    ["a 태스크", stored(list(ref("a")))],
    ["a 태스크 inside another", { ...stored(list(ref("a"))), "tasks:lookup": [looked(["a", "일", detail(list(ref("b")))])] }],
    ["an 첨부", stored(file("pdf"))],
  ])("refuses when %s was never seen here", async (_, kept) => {
    await expect(exported(device(kept))).rejects.toThrow();
  });
});

describe("fileStem", () => {
  it("drops characters that do not show, and keeps joined emoji", () => {
    expect(fileStem("\u200B")).toBe("제목 없음");
    expect(fileStem("가\u202E나 👩‍💻")).toBe("가나 👩‍💻");
  });

  it.each([
    ["회의록", "회의록"],
    ['a/b\\c:d*e?f"g<h>i|j', "a b c d e f g h i j"],
    ["  줄\n바꿈\t\u0007 정리  ", "줄 바꿈 정리"],
    ["..숨김", "숨김"],
    ["끝에 점. .", "끝에 점"],
    ["한글".normalize("NFD"), "한글"],
    ["CON", "_CON"],
    ["com1.회의", "_com1.회의"],
    ["콘솔 CON", "콘솔 CON"],
    ["console", "console"],
    ["", "제목 없음"],
    [" ??? ", "제목 없음"],
    ["...", "제목 없음"],
  ])("%j → %j", (title, stem) => {
    expect(fileStem(title)).toBe(stem);
  });

  it("fits in 255 bytes with .md, without cutting a character in half", () => {
    expect(fileStem("가".repeat(100))).toBe("가".repeat(84));
    expect(fileStem("a".repeat(300))).toBe("a".repeat(252));
    // 25 bytes each, joined from four people.
    expect(fileStem("👨‍👩‍👧‍👦".repeat(20))).toBe("👨‍👩‍👧‍👦".repeat(10));
  });
});
