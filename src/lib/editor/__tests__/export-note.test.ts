/**
 * One 노트 as a `.md` file, from its body alone, against a stand-in for the
 * backend that answers as `tasks.lookup`, `notes.linkTargets` and
 * `attachments.get` do.
 */
import { describe, it, expect } from "vitest";
import { getFunctionName } from "convex/server";
import { exportNote, fileStem } from "../export-note";
import type { DocNode } from "../../../../convex/noteDoc";
import { LIST_LIMIT } from "../../../../convex/limits";

interface Backend {
  tasks?: Record<string, { title: string; status: string; detail?: string; deleted?: boolean }>;
  titles?: Record<string, string>;
  files?: Record<string, { fileName: string; mimeType: string; url: string }>;
}

function client({ tasks = {}, titles = {}, files = {} }: Backend) {
  return {
    query: async (ref: never, args: { taskIds: string[]; noteIds: string[]; attachmentId: string }) => {
      switch (getFunctionName(ref)) {
        case "tasks:lookup":
          return args.taskIds.slice(0, LIST_LIMIT).map((taskId) => ({ taskId, task: tasks[taskId] ?? null }));
        case "notes:linkTargets":
          return args.noteIds.slice(0, LIST_LIMIT).map((noteId) => ({ noteId, title: titles[noteId] ?? null }));
        case "attachments:get":
          return files[args.attachmentId] ?? null;
        default:
          throw new Error(`unexpected query ${getFunctionName(ref)}`);
      }
    },
  } as never;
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
  return (await exportNote(client(backend), { title: "회의", doc: { type: "doc", content } })).markdown;
}

const FILES: Backend["files"] = {
  img: { fileName: "화면 [1].png", mimeType: "image/png", url: "https://files.example/img" },
  pdf: { fileName: "회의록.pdf", mimeType: "application/pdf", url: "https://files.example/pdf" },
};

describe("exportNote", () => {
  it("names the file after the 노트", async () => {
    const { fileName } = await exportNote(client({}), { title: "12/22 회의", doc: { type: "doc", content: [p("글")] } });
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
    expect(text.match(/- \[ \] 할 일/g)).toHaveLength(ids.length);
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
    expect(text).not.toMatch(/TASKID|NOTEID|FILEID|GONEID|data-(task|note|attachment)|<!--/);
  });

  it("fails when something cannot be looked up", async () => {
    const offline = { query: () => Promise.reject(new Error("offline")) } as never;
    await expect(exportNote(offline, { title: "회의", doc: { type: "doc", content: [list(ref("a"))] } })).rejects.toThrow();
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
