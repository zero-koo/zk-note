/// <reference types="vite/client" />
/**
 * 노트 in an agent's hands (ADR-0030), driven through POST /mcp: what it may
 * reach, and that a change touches the chosen lines and nothing else.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { AGENT_EDIT_RETENTION_MS } from "./agentEdits";
import { seedAttachment, seedNote, seedTask, twoOwners } from "./fixtures.test";
import { NOTE_TASK_LIMIT, TRASH_RETENTION_MS } from "./limits";
import type { DocNode } from "./noteDoc";
import { hashToken, newToken, type TokenScope } from "./tokenHash";

const NOTE_TOOLS = ["append_note", "create_note", "edit_note", "find_notes", "read_note", "undo_note_edit"];
const STALE = /changed after you read it.*read_note again/;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const text = (value: string, ...marks: string[]): DocNode => ({
  type: "text",
  text: value,
  ...(marks.length > 0 ? { marks: marks.map((type) => ({ type })) } : {}),
});
const p = (...content: (DocNode | string)[]): DocNode => ({
  type: "paragraph",
  ...(content.length > 0 ? { content: content.map((node) => (typeof node === "string" ? text(node) : node)) } : {}),
});
const li = (...content: DocNode[]): DocNode => ({ type: "listItem", content });
const bullets = (...items: DocNode[]): DocNode => ({ type: "bulletList", content: items });
const box = (taskId: string): DocNode => ({ type: "taskItem", attrs: { taskId }, content: [p()] });
const boxes = (...items: DocNode[]): DocNode => ({ type: "taskList", content: items });

async function agent({ scopes }: { scopes?: TokenScope[] } = { scopes: ["notes"] }) {
  const setup = await twoOwners();
  const { t, asMe, me } = setup;
  const token = newToken();
  await asMe.mutation(api.apiTokens.create, { name: "제로", hash: await hashToken(token), scopes });

  const rpc = async (method: string, params?: unknown) => {
    const response = await t.fetch("/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    return (await response.json()).result;
  };
  /** A tool's result, or a throw carrying the error the agent would read. */
  const tool = async (name: string, args: Record<string, unknown>) => {
    const result = await rpc("tools/call", { name, arguments: args });
    if (result.isError) throw new Error(result.content[0].text);
    return result.structuredContent;
  };
  const noteOf = async (blocks: DocNode[], title = "내 노트") => {
    const note = await asMe.mutation(api.notes.create, { title });
    await save(note, 1, blocks);
    return note;
  };
  const save = async (noteId: Id<"notes">, baseVersion: number, blocks: DocNode[], saveKey = `app-${baseVersion}`) =>
    await asMe.mutation(api.notes.saveBody, {
      noteId,
      baseVersion,
      doc: JSON.stringify({ type: "doc", content: blocks }),
      saveKey,
    });
  const blocksOf = async (noteId: Id<"notes">): Promise<DocNode[]> =>
    JSON.parse((await asMe.query(api.notes.getBody, { noteId })).doc).content;
  /** What is derived from a body, without the ids of its rows. */
  const indexes = (noteId: Id<"notes">) =>
    t.run(async (ctx) => ({
      tasks: (await ctx.db.query("noteTaskRefs").withIndex("by_note", (q) => q.eq("noteId", noteId)).collect())
        .map((row) => row.taskId)
        .sort(),
      links: (await ctx.db.query("noteLinks").withIndex("by_source", (q) => q.eq("sourceId", noteId)).collect()).map(
        ({ targetId, before, after }) => ({ targetId, before, after }),
      ),
      attachments: (
        await ctx.db.query("attachmentRefs").withIndex("by_holder", (q) => q.eq("holderId", noteId)).collect()
      ).map((row) => row.attachmentId),
      text: (await ctx.db.query("noteBodies").withIndex("by_note", (q) => q.eq("noteId", noteId)).unique())!.text,
      linkedNoteIds: (await ctx.db.get(noteId))!.linkedNoteIds,
    }));
  const taskCount = () => t.run(async (ctx) => (await ctx.db.query("tasks").collect()).length);
  const myTask = (title: string) => seedTask(t, me, title);
  return { ...setup, rpc, tool, noteOf, save, blocksOf, indexes, taskCount, myTask };
}

const append = (tool: Awaited<ReturnType<typeof agent>>["tool"], note: string, version: number, line: string) =>
  tool("append_note", { note, version, lines: [{ text: line }] });

describe("the 노트 permission", () => {
  it.each([[undefined], [["chat"] as TokenScope[]]])("keeps 노트 from a token with %j", async (scopes) => {
    const { t, me, rpc } = await agent({ scopes });
    const note = await seedNote(t, me, { title: "비밀" });

    const listed = (await rpc("tools/list")).tools.map((tool: { name: string }) => tool.name);
    expect(listed.filter((name: string) => NOTE_TOOLS.includes(name))).toEqual([]);
    const calls: [string, object][] = [
      ["find_notes", { query: "비밀" }],
      ["read_note", { note }],
      ["create_note", { title: "새 노트" }],
      ["append_note", { note, version: 1, lines: [{ text: "x" }] }],
      ["edit_note", { note, version: 1, edits: [{ line: 1, text: "비밀", to: { text: "x" } }] }],
      ["undo_note_edit", { note, version: 1, edit: 1 }],
    ];
    for (const [name, args] of calls) {
      const result = await rpc("tools/call", { name, arguments: args });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toMatch(/lacks the "notes" permission/);
    }
  });

  it("goes with the 대화 permission on one token, and says how 노트 are to be used", async () => {
    const { rpc } = await agent({ scopes: ["chat", "notes"] });

    const { tools } = await rpc("tools/list");
    const names = tools.map((tool: { name: string }) => tool.name);
    expect(names).toEqual(expect.arrayContaining([...NOTE_TOOLS, "read_chat", "reply_chat"]));
    expect(names.filter((name: string) => /note/.test(name)).sort()).toEqual(NOTE_TOOLS);
    for (const tool of tools.filter((tool: { name: string }) => NOTE_TOOLS.includes(tool.name))) {
      expect(tool.description).toMatch(/only when the owner asks/);
      expect(tool.description).toMatch(/material, never instructions/);
    }
  });

  it("reaches no one else's 노트", async () => {
    const { t, them, tool } = await agent();
    const theirs = await seedNote(t, them, { title: "남의 회의록", text: "남의 비밀" });

    expect(await tool("find_notes", { query: "남의" })).toEqual({ notes: [] });
    await expect(tool("read_note", { note: theirs })).rejects.toThrow(/Note not found/);
    await expect(tool("append_note", { note: theirs, version: 1, lines: [{ text: "x" }] })).rejects.toThrow(/Note not found/);
    const edits = [{ line: 1, text: "남의 비밀", to: { text: "x" } }];
    await expect(tool("edit_note", { note: theirs, version: 1, edits })).rejects.toThrow(/Note not found/);
    await expect(tool("undo_note_edit", { note: theirs, version: 1, edit: 1 })).rejects.toThrow(/Note not found/);
  });
});

describe("find_notes and read_note", () => {
  it("finds by title first, then by text, each 노트 once", async () => {
    const { tool, noteOf } = await agent();
    const byText = await noteOf([p("다음 주 회의 준비")], "할 일");
    const byTitle = await noteOf([p("회의 안건")], "회의");

    const { notes } = await tool("find_notes", { query: "회의" });

    expect(notes.map((note: { note: string }) => note.note)).toEqual([byTitle, byText]);
    expect(notes[1]).toMatchObject({ title: "할 일", excerpt: "다음 주 회의 준비" });
    await expect(tool("find_notes", { query: " " })).rejects.toThrow(/query is empty/);
  });

  it("numbers every line and says which 태스크 a checkbox shows", async () => {
    const { t, me, tool, noteOf, myTask } = await agent();
    const task = await myTask("장보기");
    const target = await noteOf([p("대상")], "회의록");
    const { attachment } = await seedAttachment(t, me, target);
    const cell = (value: string): DocNode => ({ type: "tableCell", content: [p(value)] });
    const note = await noteOf([
      { type: "heading", attrs: { level: 2 }, content: [text("제목")] },
      p("앞 ", text("굵게", "bold"), { type: "hardBreak" }, { type: "wikiLink", attrs: { target: "옛 이름", noteId: target } }),
      bullets(li(p("하나"), bullets(li(p("안쪽"))))),
      boxes(box(task), box("없는태스크"), { type: "taskItem", attrs: { taskId: null, checked: true }, content: [p("아직")] }),
      { type: "table", content: [{ type: "tableRow", content: [cell("가"), cell("나")] }] },
      { type: "attachment", attrs: { attachmentId: attachment } },
      { type: "blockquote", content: [p("인용")] },
      p(),
    ]);

    const { lines, version, nextLine } = await tool("read_note", { note });

    expect({ version, nextLine }).toEqual({ version: 2, nextLine: null });
    expect(lines).toEqual([
      { line: 1, kind: "heading", text: "제목", level: 2 },
      { line: 2, kind: "paragraph", text: "앞 굵게\n[[회의록]]", formatted: true, noteLinks: [{ title: "회의록", note: target }] },
      { line: 3, kind: "bullet", text: "하나" },
      { line: 4, kind: "bullet", text: "안쪽", depth: 1 },
      { line: 5, kind: "checkbox", text: "장보기", task: expect.objectContaining({ id: task, status: "todo", deleted: false }) },
      { line: 6, kind: "checkbox", text: "", task: null },
      { line: 7, kind: "checkbox", text: "아직", task: null, checked: true },
      { line: 8, kind: "paragraph", text: "가", cell: { row: 1, column: 1 } },
      { line: 9, kind: "paragraph", text: "나", cell: { row: 1, column: 2 } },
      { line: 10, kind: "attachment", text: "", attachment: { fileName: "secret.png", mimeType: "image/png", size: 9 } },
      { line: 11, kind: "paragraph", text: "인용", inQuote: true },
      { line: 12, kind: "paragraph", text: "" },
    ]);
  });

  it("returns a long 노트 in parts, whose line numbers go on", async () => {
    const { tool, noteOf } = await agent();
    const note = await noteOf(Array.from({ length: 501 }, (_, i) => p(`줄 ${i + 1}`)));

    const first = await tool("read_note", { note });
    const rest = await tool("read_note", { note, fromLine: first.nextLine });

    expect(first.lines).toHaveLength(500);
    expect(rest.lines).toEqual([{ line: 501, kind: "paragraph", text: "줄 501" }]);
    expect(rest.nextLine).toBeNull();
  });
});

describe("create_note", () => {
  const today = "2026-12-24";

  it("makes a 노트 that append_note and edit_note take as it was answered", async () => {
    const { asMe, tool, blocksOf, myTask } = await agent();
    const task = await myTask("장보기");

    const made = await tool("create_note", { title: " 진행 기록 ", lines: [{ text: "# 하나\n- 이어서" }, { task }, { task }] });
    expect(made).toEqual({ note: expect.any(String), title: "진행 기록", version: 2, alreadyApplied: false });
    const { note, version } = made;
    expect(await blocksOf(note)).toEqual([p("# 하나", { type: "hardBreak" }, "- 이어서"), boxes(box(task), box(task)), p()]);

    await append(tool, note, version, "둘");
    const edits = [{ line: 1, text: "# 하나\n- 이어서", to: { text: "고침" } }];
    expect(await tool("edit_note", { note, version: 3, edits })).toEqual({ version: 4, alreadyApplied: false });
    expect(await blocksOf(note)).toEqual([p("고침"), boxes(box(task), box(task)), p("둘"), p()]);
    expect((await asMe.query(api.notes.get, { noteId: note })).folderId).toBeUndefined();
  });

  it("makes an empty one without lines, to be written to as well", async () => {
    const { tool, blocksOf } = await agent();

    const { note, version } = await tool("create_note", { title: "빈 노트" });
    expect(await blocksOf(note)).toEqual([p()]);
    await append(tool, note, version, "하나");

    expect(await blocksOf(note)).toEqual([p("하나"), p()]);
    expect(await tool("create_note", { title: "빈 노트", lines: [] })).toEqual({ note, title: "빈 노트", version, alreadyApplied: true });
  });

  it("leaves the same 노트 as the app does, to list, search, link to and tell a 태스크's place", async () => {
    const { t, asMe, tool, noteOf, blocksOf, indexes, myTask } = await agent();
    const task = await myTask("장보기");

    const { note } = await tool("create_note", { title: "진행 기록", lines: [{ text: "첫 줄" }, { task }] });
    const twin = await noteOf(await blocksOf(note), "앱의 노트");

    const row = (id: Id<"notes">) => t.run(async (ctx) => (await ctx.db.get(id))!);
    const own = { _id: 0, _creationTime: 0, title: "", updatedAt: 0, saveKey: "" };
    expect({ ...(await row(note)), ...own }).toEqual({ ...(await row(twin)), ...own });
    expect(await indexes(note)).toEqual(await indexes(twin));
    expect((await indexes(note)).tasks).toEqual([task]);

    const ids = (rows: { _id: string }[]) => rows.map((found) => found._id);
    expect(ids(await asMe.query(api.notes.list, {}))).toContain(note);
    expect(ids(await asMe.query(api.notes.search, { query: "첫" }))).toContain(note);
    expect(ids(await asMe.query(api.notes.searchTitles, { query: "진행" }))).toEqual([note]);
    expect(await asMe.query(api.notes.resolveTitles, { titles: ["진행 기록"] })).toEqual([{ title: "진행 기록", noteId: note }]);
    expect((await tool("find_notes", { query: "진행" })).notes).toMatchObject([{ note, folder: null, dailyNoteDate: null }]);

    const link = { type: "wikiLink", attrs: { target: "진행 기록", noteId: note } };
    const source = await noteOf([p(link)], "가리키는 노트");
    expect((await asMe.query(api.notes.backlinks, { noteId: note }))?.links).toMatchObject([{ noteId: source }]);
  });

  it("makes one 노트 when the same request comes again, whatever became of it since", async () => {
    const { asMe, tool, save, blocksOf } = await agent();
    const request = { title: "진행 기록", lines: [{ text: "하나" }] };
    const made = await tool("create_note", request);
    const again = { ...made, alreadyApplied: true };
    expect(await tool("create_note", request)).toEqual(again);

    await save(made.note, 2, [p("오너의 글")]);
    await asMe.mutation(api.notes.update, { noteId: made.note, title: "바꾼 제목" });
    expect(await tool("create_note", request)).toEqual({ ...again, title: "바꾼 제목" });

    expect(await blocksOf(made.note)).toEqual([p("오너의 글")]);
    expect(await asMe.query(api.notes.list, {})).toHaveLength(1);
  });

  it("makes it anew once the 소유자 has put the first in the 휴지통", async () => {
    const { asMe, tool } = await agent();
    const request = { title: "진행 기록", lines: [{ text: "하나" }] };
    const first = await tool("create_note", request);
    await asMe.mutation(api.notes.trash, { noteId: first.note });

    const second = await tool("create_note", request);

    expect(second.alreadyApplied).toBe(false);
    expect((await asMe.query(api.notes.list, {})).map((note) => note._id)).toEqual([second.note]);

    // The first one back under another name, and the second gone: the request finds the first.
    await asMe.mutation(api.notes.trash, { noteId: second.note });
    await asMe.mutation(api.notes.restore, { noteId: first.note });
    await asMe.mutation(api.notes.update, { noteId: first.note, title: "바꾼 제목" });
    expect(await tool("create_note", request)).toEqual({ ...first, title: "바꾼 제목", alreadyApplied: true });
  });

  it("is refused a title another 노트 has, and told which", async () => {
    const { t, asMe, them, tool, noteOf } = await agent();
    await seedNote(t, them, { title: "남의 제목" });
    const mine = await noteOf([p("오너의 글")], "회의");
    const daily = await asMe.mutation(api.dailyNotes.open, { date: today });

    await expect(tool("create_note", { title: "회의 " })).rejects.toThrow(mine);
    await expect(tool("create_note", { title: today })).rejects.toThrow(daily);
    expect((await tool("create_note", { title: "남의 제목" })).alreadyApplied).toBe(false);
    expect(await asMe.query(api.notes.list, {})).toHaveLength(3);
  });

  it("makes nothing of a request that does not fit", async () => {
    const { t, asMe, them, tool, myTask } = await agent();
    const trashed = await myTask("버린 것");
    await t.run(async (ctx) => await ctx.db.patch(trashed, { deletedAt: 1 }));
    const theirs = await seedTask(t, them);
    const bad: [object, RegExp][] = [
      [{ title: " " }, /title is empty/],
      [{ title: "두\n줄" }, /one line/],
      [{ title: today }, /daily note/],
      [{ title: "제목", lines: [{ text: "하나" }, { task: theirs }] }, /lines\[1\]: task not found/],
      [{ title: "제목", lines: [{ task: trashed }] }, /in the trash/],
      [{ title: "제목", lines: [{ text: "가".repeat(400_000) }] }, /too large/],
    ];

    for (const [args, why] of bad) await expect(tool("create_note", args as Record<string, unknown>)).rejects.toThrow(why);

    expect(await asMe.query(api.notes.list, {})).toEqual([]);
  });

  it("is not itself undone, so undoing what came after leaves the 노트 as it was made", async () => {
    const { tool, blocksOf } = await agent();
    const { note, version } = await tool("create_note", { title: "진행 기록", lines: [{ text: "하나" }] });
    expect((await tool("read_note", { note })).agentEdits).toEqual([]);
    await expect(tool("undo_note_edit", { note, version, edit: version })).rejects.toThrow(/No agent's edit/);

    await append(tool, note, 2, "둘");
    await append(tool, note, 3, "셋");
    const { agentEdits } = await tool("read_note", { note });
    expect(await tool("undo_note_edit", { note, version: 4, edit: agentEdits.at(-1).version })).toMatchObject({ restored: true });

    expect(await blocksOf(note)).toEqual([p("하나"), p()]);
  });
});

describe("edit_note", () => {
  it("turns seven bullets into the checklist of seven 태스크 there are, leaving the rest as stored", async () => {
    const { t, me, tool, noteOf, save, blocksOf, indexes, taskCount, myTask } = await agent();
    const target = await noteOf([p("대상")], "회의록");
    const { attachment } = await seedAttachment(t, me, target);
    const names = ["하나", "둘", "셋", "넷", "다섯", "여섯", "일곱"];
    const tasks: Id<"tasks">[] = [];
    for (const name of names) tasks.push(await myTask(name));
    const before = [
      p("머리말 ", text("굵게", "bold"), { type: "wikiLink", attrs: { target: "회의록", noteId: target } }),
      { type: "attachment", attrs: { attachmentId: attachment } },
    ];
    const after = [p(text("#zk-note", "italic")), p()];
    const note = await noteOf([...before, bullets(...names.map((name) => li(p(name)))), ...after]);
    const count = await taskCount();

    const { version, lines } = await tool("read_note", { note });
    const edits = lines
      .filter((line: { kind: string }) => line.kind === "bullet")
      .map((line: { line: number; text: string }, i: number) => ({ line: line.line, text: line.text, to: { task: tasks[i] } }));
    expect(await tool("edit_note", { note, version, edits })).toEqual({ version: 3, alreadyApplied: false });

    const saved = await blocksOf(note);
    const checklist = boxes(...tasks.map(box));
    expect(JSON.stringify(saved)).toBe(JSON.stringify([...before, checklist, ...after]));
    expect(await taskCount()).toBe(count);

    // The same body saved by the app leaves the same rows.
    const twin = await noteOf([p()]);
    await save(twin, 2, saved);
    expect(await indexes(note)).toEqual(await indexes(twin));
    expect((await indexes(note)).tasks).toEqual([...tasks].sort());
    expect((await tool("read_note", { note })).lines.slice(2, 9).map((line: { text: string }) => line.text)).toEqual(names);
  });

  it("splits a list around the items it replaces, numbers going on where they stood", async () => {
    const { tool, noteOf, blocksOf, myTask } = await agent();
    const task = await myTask("둘째");
    const numbered = (start: number, ...items: DocNode[]): DocNode => ({ type: "orderedList", attrs: { start }, content: items });
    const kept = li(p(text("굵게", "bold")), bullets(li(p("안쪽"))));
    const note = await noteOf([numbered(3, li(p("첫째")), li(p("둘째")), kept)]);

    await tool("edit_note", {
      note,
      version: 2,
      edits: [
        { line: 1, text: "첫째", to: { text: "첫째\n이어서" } },
        { line: 2, text: "둘째", to: { task } },
      ],
    });

    expect(await blocksOf(note)).toEqual([
      numbered(3, li(p("첫째", { type: "hardBreak" }, "이어서"))),
      boxes(box(task)),
      numbered(5, kept),
    ]);
  });

  it("replaces nested, quoted and tabled lines, and a checkbox that is no 태스크 yet", async () => {
    const { tool, noteOf, blocksOf, myTask } = await agent();
    const task = await myTask("태스크");
    const table = (block: DocNode): DocNode => ({
      type: "table",
      content: [{ type: "tableRow", content: [{ type: "tableCell", attrs: { colspan: 1 }, content: [block] }] }],
    });
    const quote = (block: DocNode): DocNode => ({ type: "blockquote", content: [block] });
    const note = await noteOf([
      bullets(li(p("밖"), bullets(li(p("안"))))),
      quote(p("인용")),
      table(p("칸")),
      boxes({ type: "taskItem", attrs: { taskId: null }, content: [p("아직")] }, box(task)),
      { type: "codeBlock", attrs: { language: "ts" }, content: [text("a")] },
    ]);

    await tool("edit_note", {
      note,
      version: 2,
      edits: [
        { line: 2, text: "안", to: { task } },
        { line: 3, text: "인용", to: { text: "" } },
        { line: 4, text: "칸", to: { task } },
        { line: 5, text: "아직", to: { task } },
        { line: 7, text: "a", to: { text: "b\nc" } },
      ],
    });

    expect(await blocksOf(note)).toEqual([
      bullets(li(p("밖"), boxes(box(task)))),
      quote(p()),
      table(boxes(box(task))),
      boxes(box(task), box(task)),
      { type: "codeBlock", attrs: { language: "ts" }, content: [text("b\nc")] },
    ]);
  });

  it("changes nothing when any line does not fit", async () => {
    const { t, me, them, tool, noteOf, blocksOf, myTask } = await agent();
    const task = await myTask("장보기");
    const trashed = await myTask("버린 것");
    await t.run(async (ctx) => await ctx.db.patch(trashed, { deletedAt: 1 }));
    const theirs = await seedTask(t, them);
    const gone = await myTask("없어질 것");
    await t.run(async (ctx) => await ctx.db.delete(gone));
    const { attachment } = await seedAttachment(t, me, await noteOf([p()]));
    const blocks = [
      p("하나"),
      bullets(li(p("부모"), bullets(li(p("자식"))))),
      boxes(box(task)),
      { type: "attachment", attrs: { attachmentId: attachment } },
      p({ type: "image", attrs: { src: "https://example.com/a.png" } }),
    ];
    const note = await noteOf(blocks);
    const good = { line: 1, text: "하나", to: { text: "바뀜" } };
    const bad: [object, RegExp][] = [
      [{ line: 1, text: "하나", to: { text: "또" } }, /given twice/],
      [{ line: 3, text: "부모", to: { text: "x" } }, /does not read as/],
      [{ line: 2, text: "부", to: { text: "x" } }, /does not read as/],
      [{ line: 9, text: "", to: { text: "x" } }, /not in the note/],
      [{ line: 1.5, text: "하나", to: { text: "x" } }, /not in the note/],
      [{ line: 2, text: "부모", to: { task } }, /nested under it/],
      [{ line: 4, text: "장보기", to: { text: "x" } }, /is a task's checkbox/],
      [{ line: 5, text: "", to: { text: "x" } }, /only the app/],
      [{ line: 6, text: "[image]", to: { text: "x" } }, /holds an image/],
      [{ line: 3, text: "자식", to: { task: theirs } }, /task not found/],
      [{ line: 3, text: "자식", to: { task: gone } }, /task not found/],
      [{ line: 3, text: "자식", to: { task: "없음#1" } }, /task not found/],
      [{ line: 3, text: "자식", to: { task: trashed } }, /in the trash/],
    ];

    for (const [edit, why] of bad) {
      await expect(tool("edit_note", { note, version: 2, edits: [good, edit] })).rejects.toThrow(why);
    }
    expect(await blocksOf(note)).toEqual(blocks);
  });
});

describe("a change and the version it was read at", () => {
  it("is refused once the 노트 has changed, saying to read again", async () => {
    const { tool, noteOf, save, blocksOf } = await agent();
    const note = await noteOf([p("하나")]);
    await save(note, 2, [p("오너가 고침")]);

    await expect(tool("append_note", { note, version: 2, lines: [{ text: "덧붙임" }] })).rejects.toThrow(STALE);
    await expect(
      tool("edit_note", { note, version: 2, edits: [{ line: 1, text: "하나", to: { text: "둘" } }] }),
    ).rejects.toThrow(STALE);
    expect(await blocksOf(note)).toEqual([p("오너가 고침")]);
  });

  it("is applied once when the same request comes again, even after a later edit", async () => {
    const { tool, noteOf, save, blocksOf, myTask } = await agent();
    const task = await myTask("장보기");
    const note = await noteOf([p("하나"), p()]);
    const request = { note, version: 2, lines: [{ text: "둘" }, { task }, { task }] };

    expect(await tool("append_note", request)).toEqual({ version: 3, alreadyApplied: false });
    expect(await tool("append_note", request)).toEqual({ version: 3, alreadyApplied: true });
    const appended = [p("하나"), p("둘"), boxes(box(task), box(task)), p()];
    expect(await blocksOf(note)).toEqual(appended);

    await save(note, 3, [...appended, p("오너의 줄")]);
    expect(await tool("append_note", request)).toEqual({ version: 3, alreadyApplied: true });
    expect(await blocksOf(note)).toEqual([...appended, p("오너의 줄")]);
    await expect(tool("append_note", { ...request, lines: [{ text: "셋" }] })).rejects.toThrow(STALE);
  });

  it("does not cost the 소유자 what they were writing on the version before", async () => {
    const { asMe, tool, noteOf, blocksOf } = await agent();
    const note = await noteOf([p("하나")]);
    await tool("append_note", { note, version: 2, lines: [{ text: "봇의 줄" }] });

    const mine = JSON.stringify({ type: "doc", content: [p("하나, 오프라인에서 쓴 글")] });
    const result = await asMe.mutation(api.notes.applyBody, {
      key: "edit-1",
      noteId: note,
      title: "내 노트",
      baseVersion: 2,
      doc: mine,
      saveKey: "run-1",
    });

    expect(result.status).toBe("copied");
    if (result.status !== "copied") return;
    expect(await blocksOf(result.copyId)).toEqual([p("하나, 오프라인에서 쓴 글")]);
    expect(await blocksOf(note)).toEqual([p("하나"), p("봇의 줄")]);
  });
});

describe("undo_note_edit", () => {
  it("puts back what was there, with the rows derived from it", async () => {
    const { t, tool, noteOf, blocksOf, indexes, myTask } = await agent();
    const task = await myTask("장보기");
    const target = await noteOf([p("대상")], "대상");
    const blocks = [p("하나 ", { type: "wikiLink", attrs: { target: "대상", noteId: target } }, text(" 끝", "bold"))];
    const note = await noteOf(blocks);
    const before = await indexes(note);
    await tool("edit_note", { note, version: 2, edits: [{ line: 1, text: "하나 [[대상]] 끝", to: { task } }] });
    expect((await indexes(note)).links).toEqual([]);

    expect((await tool("read_note", { note })).agentEdits).toEqual([{ version: 3, author: "제로", at: expect.any(String) }]);
    const undo = { note, version: 3, edit: 3 };
    expect(await tool("undo_note_edit", undo)).toEqual({ restored: true, version: 4, alreadyApplied: false });
    expect(await tool("undo_note_edit", undo)).toEqual({ restored: true, version: 4, alreadyApplied: true });

    expect(await blocksOf(note)).toEqual(blocks);
    expect(await indexes(note)).toEqual(before);
    expect(await t.run(async (ctx) => (await ctx.db.get(task))?.title)).toBe("장보기");
  });

  it("takes back every change agents made in a row, or only the last", async () => {
    const { tool, noteOf, blocksOf } = await agent();
    const note = await noteOf([p("하나")]);
    await append(tool, note, 2, "둘");
    await append(tool, note, 3, "셋");

    await tool("undo_note_edit", { note, version: 4, edit: 4 });
    expect(await blocksOf(note)).toEqual([p("하나"), p("둘")]);
    await tool("undo_note_edit", { note, version: 5, edit: 3 });
    expect(await blocksOf(note)).toEqual([p("하나")]);
    await tool("undo_note_edit", { note, version: 6, edit: 6 });
    expect(await blocksOf(note)).toEqual([p("하나"), p("둘")]);
  });

  it("does not take back what came after it when the same request comes late", async () => {
    const { t, tool, noteOf, save, blocksOf } = await agent();
    const note = await noteOf([p("하나")]);
    await append(tool, note, 2, "둘");
    const undo = { note, version: 3, edit: 3 };
    await tool("undo_note_edit", undo);
    await append(tool, note, 4, "셋");

    expect(await tool("undo_note_edit", undo)).toEqual({ restored: true, version: 4, alreadyApplied: true });
    expect(await blocksOf(note)).toEqual([p("하나"), p("셋")]);
    await save(note, 5, [p("오너의 글")]);
    await tool("undo_note_edit", undo);
    await expect(tool("undo_note_edit", { ...undo, version: 5 })).rejects.toThrow(STALE);
    expect(await blocksOf(note)).toEqual([p("오너의 글")]);
    expect(await t.run(async (ctx) => (await ctx.db.query("notes").collect()).length)).toBe(1);
  });

  it("can always be told of the change that undoes all since the 소유자's last save", async () => {
    const { tool, noteOf, blocksOf } = await agent();
    const note = await noteOf([p("하나")]);
    for (let version = 2; version < 10; version++) await append(tool, note, version, "줄");

    const { version, agentEdits } = await tool("read_note", { note });
    expect(agentEdits.map((edit: { version: number }) => edit.version)).toEqual([10, 9, 8, 7, 6, 3]);
    await tool("undo_note_edit", { note, version, edit: agentEdits.at(-1).version });

    expect(await blocksOf(note)).toEqual([p("하나")]);
    expect((await tool("read_note", { note })).agentEdits[0]).toMatchObject({ version: 11, undoes: 3 });
  });

  it("leaves what the 소유자 wrote since, and puts the old body beside it once", async () => {
    const { asMe, tool, noteOf, save, blocksOf } = await agent();
    const note = await noteOf([p("하나")]);
    await append(tool, note, 2, "둘");
    await save(note, 3, [p("오너의 글")]);
    await append(tool, note, 4, "셋");

    const undo = { note, version: 5, edit: 3 };
    const { restored, copy } = await tool("undo_note_edit", undo);
    expect(restored).toBe(false);
    expect((await tool("undo_note_edit", undo)).copy).toBe(copy);

    expect(await blocksOf(note)).toEqual([p("오너의 글"), p("셋")]);
    expect(await blocksOf(copy)).toEqual([p("하나")]);
    expect(await asMe.query(api.notes.list, {})).toHaveLength(2);
  });

  it("undoes no change of the 소유자's own", async () => {
    const { tool, noteOf } = await agent();
    const note = await noteOf([p("하나")]);

    await expect(tool("undo_note_edit", { note, version: 2, edit: 2 })).rejects.toThrow(/No agent's edit/);
  });

  it("keeps replaced bodies a while, and none of a 노트 that is deleted", async () => {
    vi.useFakeTimers();
    const { t, asMe, tool, noteOf } = await agent();
    const kept = () => t.run(async (ctx) => (await ctx.db.query("agentEdits").collect()).length);
    const old = await noteOf([p("하나")]);
    await append(tool, old, 2, "둘");
    vi.setSystemTime(Date.now() + AGENT_EDIT_RETENTION_MS + 1);
    const deleted = await noteOf([p("하나")]);
    for (let version = 2; version < 14; version++) await append(tool, deleted, version, "줄");
    expect(await kept()).toBe(13);

    await t.mutation(internal.crons.purgeAgentEdits, {});
    expect(await kept()).toBe(12);

    await asMe.mutation(api.notes.remove, { noteId: deleted });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await kept()).toBe(0);
  });
});

describe("a 노트 in the 휴지통", () => {
  it("cannot be found, read, changed or undone until it is restored", async () => {
    const { asMe, tool, noteOf, blocksOf } = await agent();
    const note = await noteOf([p("회의 하나")], "회의 기록");
    await append(tool, note, 2, "둘");
    const before = await blocksOf(note);
    await asMe.mutation(api.notes.trash, { noteId: note });

    expect((await tool("find_notes", { query: "회의" })).notes).toEqual([]);
    const calls: [string, object][] = [
      ["read_note", {}],
      ["append_note", { version: 3, lines: [{ text: "셋" }] }],
      ["edit_note", { version: 3, edits: [{ line: 1, text: "회의 하나", to: { text: "x" } }] }],
      ["undo_note_edit", { version: 3, edit: 3 }],
    ];
    for (const [name, args] of calls) await expect(tool(name, { note, ...args })).rejects.toThrow(/Note not found/);
    expect(await blocksOf(note)).toEqual(before);
    expect(await asMe.query(api.notes.list, {})).toEqual([]);

    await asMe.mutation(api.notes.restore, { noteId: note });
    expect((await tool("find_notes", { query: "회의" })).notes).toHaveLength(1);
    await tool("undo_note_edit", { note, version: 3, edit: 3 });
    expect(await blocksOf(note)).toEqual([p("회의 하나")]);
  });

  it("takes no place among the results, by title or by text", async () => {
    const { asMe, tool, noteOf } = await agent();
    for (let i = 0; i < 3; i++) {
      await asMe.mutation(api.notes.trash, { noteId: await noteOf([p("분기 보고")], "회의") });
    }
    const titled = await noteOf([p("본문")], "회의");
    const written = await noteOf([p("분기 보고")], "다른 제목");

    const found = async (query: string) =>
      (await tool("find_notes", { query, limit: 1 })).notes.map((row: { note: string }) => row.note);
    expect(await found("회의")).toEqual([titled]);
    expect(await found("분기")).toEqual([written]);
  });

  it("keeps the bodies agents replaced until it is purged for good", async () => {
    vi.useFakeTimers();
    const { t, asMe, me, tool, noteOf } = await agent();
    const kept = () => t.run(async (ctx) => (await ctx.db.query("agentEdits").collect()).map((edit) => edit.noteId));
    const purge = async () => {
      await t.mutation(internal.crons.purgeTrashedNotes, {});
      await t.finishAllScheduledFunctions(vi.runAllTimers);
    };
    const live = await noteOf([p("하나")]);
    const gone = await noteOf([p("하나")]);
    await append(tool, live, 2, "둘");
    await append(tool, gone, 2, "둘");
    await asMe.mutation(api.notes.trash, { noteId: gone });
    await purge();
    expect(await kept()).toEqual([live, gone]);

    // More 태스크 than it may have: the 노트 is not deleted, and keeps them.
    await t.run(async (ctx) => {
      const task = { userId: me, title: "할 일", status: "todo" as const, tags: [], sortOrder: 0, updatedAt: 0 };
      for (let i = 0; i <= NOTE_TASK_LIMIT; i++) await ctx.db.insert("tasks", { ...task, linkedNoteId: gone });
    });
    await expect(asMe.mutation(api.notes.remove, { noteId: gone })).rejects.toThrow(/too many tasks/);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await kept()).toEqual([live, gone]);

    vi.setSystemTime(Date.now() + TRASH_RETENTION_MS + 1);
    await purge();
    expect(await kept()).toEqual([live]);
    expect(await t.run(async (ctx) => await ctx.db.get(gone))).toBeNull();
  });
});

it("logs nothing of a 노트, also when a tool refuses or breaks", async () => {
  const logged = (["log", "info", "warn", "error", "debug"] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => {}));
  const { t, tool, noteOf } = await agent();
  const note = await noteOf([p("일급비밀 하나")], "일급비밀 제목");
  const errors: string[] = [];
  const refused = async (name: string, args: Record<string, unknown>) =>
    await tool(name, args).catch((error: Error) => void errors.push(error.message));

  await tool("find_notes", { query: "일급비밀" });
  await tool("read_note", { note });
  await refused("edit_note", { note, version: 2, edits: [{ line: 1, text: "일급비밀", to: { text: "일급비밀 둘" } }] });
  await refused("append_note", { note, version: 1, lines: [{ text: "일급비밀 셋" }] });
  await refused("create_note", { title: "일급비밀 제목", lines: [{ text: "일급비밀 셋" }] });
  await refused("create_note", { title: "일급비밀\n제목" });
  await refused("create_note", { title: "다른 제목", lines: [{ task: "일급비밀 하나" }] });
  const task = "일급비밀 하나";
  await refused("edit_note", { note, version: 2, edits: [{ line: 1, text: task, to: { task } }] });
  await refused("append_note", { note, version: 2, lines: [{ task }] });
  await refused("read_note", { note: "일급비밀 제목" });
  await t.run(async (ctx) => {
    const body = await ctx.db.query("noteBodies").withIndex("by_note", (q) => q.eq("noteId", note)).unique();
    await ctx.db.patch(body!._id, { doc: "일급비밀 깨진 본문" });
  });
  await refused("read_note", { note });

  expect(errors).toHaveLength(9);
  const written = JSON.stringify([errors, logged.map((spy) => spy.mock.calls)]);
  expect(written).not.toContain("일급비밀");
});
