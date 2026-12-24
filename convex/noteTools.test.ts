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
import { CELL_TEXT_MAX, TABLE_COLUMNS_MAX, TABLE_ROWS_MAX } from "./noteLines";
import { hashToken, newToken, type TokenScope } from "./tokenHash";

const NOTE_TOOLS = [
  "add_note_table_rows",
  "append_note",
  "create_note",
  "edit_note",
  "find_notes",
  "list_tags",
  "read_note",
  "turn_note_lines_into_table",
  "undo_note_edit",
];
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
const cellOf =
  (type: string) =>
  (value: string): DocNode => ({
    type,
    attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null },
    content: [value === "" ? p() : p(value)],
  });
const th = cellOf("tableHeader");
const td = cellOf("tableCell");
const tr = (...cells: DocNode[]): DocNode => ({ type: "tableRow", content: cells });
const tableOf = (...rows: DocNode[]): DocNode => ({ type: "table", content: rows });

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
      tasks: (
        await ctx.db
          .query("noteTaskRefs")
          .withIndex("by_note", (q) => q.eq("noteId", noteId))
          .collect()
      )
        .map((row) => row.taskId)
        .sort(),
      links: (
        await ctx.db
          .query("noteLinks")
          .withIndex("by_source", (q) => q.eq("sourceId", noteId))
          .collect()
      ).map(({ targetId, before, after }) => ({ targetId, before, after })),
      attachments: (
        await ctx.db
          .query("attachmentRefs")
          .withIndex("by_holder", (q) => q.eq("holderId", noteId))
          .collect()
      ).map((row) => row.attachmentId),
      text: (await ctx.db
        .query("noteBodies")
        .withIndex("by_note", (q) => q.eq("noteId", noteId))
        .unique())!.text,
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
      ["list_tags", {}],
      ["read_note", { note }],
      ["create_note", { title: "새 노트" }],
      ["append_note", { note, version: 1, lines: [{ text: "x" }] }],
      ["edit_note", { note, version: 1, edits: [{ line: 1, text: "비밀", to: { text: "x" } }] }],
      [
        "turn_note_lines_into_table",
        { note, version: 1, lines: [{ line: 1, text: "비밀" }], table: { header: ["x"], rows: [["y"]] } },
      ],
      ["add_note_table_rows", { note, version: 1, table: { line: 1, text: "비밀" }, rows: [["x"]] }],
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
    expect(names.filter((name: string) => /note|tag/.test(name)).sort()).toEqual(NOTE_TOOLS);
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
    const table = { header: ["x"], rows: [["y"]] };
    const lines = [{ line: 1, text: "남의 비밀" }];
    await expect(tool("turn_note_lines_into_table", { note: theirs, version: 1, lines, table })).rejects.toThrow(
      /Note not found/,
    );
    await expect(tool("add_note_table_rows", { note: theirs, version: 1, table: lines[0], rows: [["y"]] })).rejects.toThrow(
      /Note not found/,
    );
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

  it("finds by 태그, alone or with words, and lists the 태그 there are", async () => {
    const { t, them, tool, noteOf } = await agent();
    const trip = await noteOf([p("숙소 #여행/제주")], "제주");
    const packing = await noteOf([p("짐 #여행 #목록")], "짐");
    await noteOf([p("비싼 곳")], "숙소");
    await noteOf([p("#2026/여름")], "여름");
    const theirs = await seedNote(t, them);
    await t.run(async (ctx) => await ctx.db.insert("noteTags", { userId: them, noteId: theirs, tag: "여행" }));
    const found = async (args: Record<string, unknown>) =>
      (await tool("find_notes", args)).notes.map((note: { note: string }) => note.note);

    expect((await found({ tag: "#여행" })).sort()).toEqual([packing, trip].sort());
    expect(await found({ tag: "여행/제주" })).toEqual([trip]);
    expect(await found({ tag: "여행", query: "숙소" })).toEqual([trip]);
    expect(await found({ tag: "여행", query: "숙소", limit: 1 })).toEqual([trip]);
    expect(await found({ tag: "여" })).toEqual([]);
    expect(await tool("list_tags", {})).toEqual({
      tags: [
        { tag: "2026/여름", notes: 1 },
        { tag: "목록", notes: 1 },
        { tag: "여행", notes: 2 },
        { tag: "여행/제주", notes: 1 },
      ],
      cut: false,
    });
  });

  it("indexes the 태그 an agent writes", async () => {
    const { tool, noteOf } = await agent();
    const note = await noteOf([p("할 일")]);

    await tool("append_note", { note, version: 2, lines: [{ text: "#여행/제주 짐 싸기 #할_일" }] });

    expect(await tool("read_note", { note })).toMatchObject({
      tags: ["여행/제주", "할_일"],
      lines: [{ text: "할 일" }, { text: "#여행/제주 짐 싸기 #할_일" }],
    });
  });

  it("numbers every line and says which 태스크 a checkbox shows", async () => {
    const { t, me, tool, noteOf, myTask } = await agent();
    const task = await myTask("장보기");
    const target = await noteOf([p("대상")], "회의록");
    const { attachment } = await seedAttachment(t, me, target);
    const cell = (value: string): DocNode => ({ type: "tableCell", content: [p(value)] });
    const note = await noteOf([
      { type: "heading", attrs: { level: 2 }, content: [text("제목")] },
      p(
        "앞 ",
        text("굵게", "bold"),
        { type: "hardBreak" },
        { type: "wikiLink", attrs: { target: "옛 이름", noteId: target } },
      ),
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
      {
        line: 2,
        kind: "paragraph",
        text: "앞 **굵게**\n[[회의록]]",
        noteLinks: [{ title: "회의록", note: target }],
      },
      { line: 3, kind: "bullet", text: "하나" },
      { line: 4, kind: "bullet", text: "안쪽", depth: 1 },
      {
        line: 5,
        kind: "checkbox",
        text: "장보기",
        task: expect.objectContaining({ id: task, status: "todo", deleted: false }),
      },
      { line: 6, kind: "checkbox", text: "", task: null },
      { line: 7, kind: "checkbox", text: "아직", task: null, checked: true },
      { line: 8, kind: "paragraph", text: "가", cell: { table: 1, row: 1, column: 1 } },
      { line: 9, kind: "paragraph", text: "나", cell: { table: 1, row: 1, column: 2 } },
      { line: 10, kind: "attachment", text: "", attachment: { fileName: "secret.png", mimeType: "image/png", size: 9 } },
      { line: 11, kind: "paragraph", text: "인용", inQuote: true },
      { line: 12, kind: "paragraph", text: "" },
    ]);
  });

  it("says a line has a color or 음영, and leaves it on the lines it does not change", async () => {
    const { tool, noteOf, blocksOf } = await agent();
    const red = p({ type: "text", text: "빨강", color: "red" });
    const washed = p({ type: "text", text: "음영", highlight: "yellow" });
    const note = await noteOf([red, washed, p("끝")]);

    const { lines, version } = await tool("read_note", { note });
    expect(lines.map(({ colored }: { colored?: true }) => colored)).toEqual([true, true, undefined]);

    await tool("edit_note", {
      note,
      version,
      edits: [
        { line: 2, text: "음영", to: { text: "새 글" } },
        { line: 3, text: "끝", to: { text: "새 끝" } },
      ],
    });
    expect(await blocksOf(note)).toEqual([red, p("새 글"), p("새 끝")]);
  });

  it("tells a 단순 체크박스 from a 태스크's and from a bullet, and keeps it when its text is changed", async () => {
    const { tool, noteOf, blocksOf, taskCount } = await agent();
    const plain = (checked: boolean | null, value: string): DocNode => ({ ...li(p(value)), attrs: { checked } });
    const note = await noteOf([bullets(plain(true, "여권"), plain(false, "충전기"), plain(null, "메모"))]);

    const { lines, version } = await tool("read_note", { note });
    expect(lines).toEqual([
      { line: 1, kind: "plainCheckbox", text: "여권", checked: true },
      { line: 2, kind: "plainCheckbox", text: "충전기", checked: false },
      { line: 3, kind: "bullet", text: "메모" },
    ]);
    await tool("edit_note", { note, version, edits: [{ line: 1, text: "여권", to: { text: "여권 사본" } }] });
    await append(tool, note, version + 1, "끝");

    expect(await blocksOf(note)).toEqual([
      bullets(plain(true, "여권 사본"), plain(false, "충전기"), plain(null, "메모")),
      p("끝"),
    ]);
    expect(await taskCount()).toBe(0);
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

    const made = await tool("create_note", {
      title: " 진행 기록 ",
      lines: [{ text: "하나\n이어서" }, { task }, { task }],
    });
    expect(made).toEqual({ note: expect.any(String), title: "진행 기록", version: 2, alreadyApplied: false });
    const { note, version } = made;
    expect(await blocksOf(note)).toEqual([p("하나", { type: "hardBreak" }, "이어서"), boxes(box(task), box(task)), p()]);

    await append(tool, note, version, "둘");
    const edits = [{ line: 1, text: "하나\n이어서", to: { text: "고침" } }];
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
    expect(await tool("create_note", { title: "빈 노트", lines: [] })).toEqual({
      note,
      title: "빈 노트",
      version,
      alreadyApplied: true,
    });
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
    expect(await asMe.query(api.notes.resolveTitles, { titles: ["진행 기록"] })).toEqual([
      { title: "진행 기록", noteId: note },
    ]);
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
    expect(await tool("undo_note_edit", { note, version: 4, edit: agentEdits.at(-1).version })).toMatchObject({
      restored: true,
    });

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
      .map((line: { line: number; text: string }, i: number) => ({
        line: line.line,
        text: line.text,
        to: { task: tasks[i] },
      }));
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
    const numbered = (start: number, ...items: DocNode[]): DocNode => ({
      type: "orderedList",
      attrs: { start },
      content: items,
    });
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
      p({ type: "text", text: "문서", marks: [{ type: "link", attrs: { href: "docs/a.md" } }] }),
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "제목" }] },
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
      [{ line: 6, text: "![](https://example.com/a.png)", to: { task } }, /holds an image/],
      [{ line: 3, text: "자식", to: { text: "## 제목" } }, /is a list item/],
      [{ line: 7, text: "[문서](docs/a.md)", to: { text: "[문서](docs/a.md)" } }, /Markdown cannot write/],
      [{ line: 8, text: "제목", to: { text: "제목\n\n- 가\n- 나" } }, /several lines/],
      [{ line: 2, text: "부모", to: { text: "- 가\n- 나" } }, /several lines/],
      [{ line: 2, text: "부모", to: { text: "| 가 |\n| --- |\n| 나 |" } }, /several lines/],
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

describe("Markdown in a 노트", () => {
  const br: DocNode = { type: "hardBreak" };
  const item = (value: string, checked: boolean | null = null): DocNode => ({ ...li(p(value)), attrs: { checked } });

  it("becomes blocks, texts one after the other read as one, and makes no 태스크", async () => {
    const { tool, blocksOf, taskCount, myTask } = await agent();
    const task = await myTask("장보기");

    const { note, version } = await tool("create_note", {
      title: "진행 기록",
      lines: [
        { text: "## 할 일\n- [ ] 여권\n- [x] 충전기" },
        { text: "- 메모" },
        { text: "" },
        { task },
        { text: "| 가 | 나 |\n|---|---|\n| 1 | **2** |" },
      ],
    });
    await tool("append_note", { note, version, lines: [{ text: "- 하나" }] });
    await tool("append_note", { note, version: version + 1, lines: [{ text: "- 둘\n\n> 끝" }] });

    expect(await blocksOf(note)).toEqual([
      { type: "heading", attrs: { level: 2 }, content: [text("할 일")] },
      bullets(item("여권", false), item("충전기", true), item("메모")),
      p(),
      boxes(box(task)),
      tableOf(tr(th("가"), th("나")), tr(td("1"), { ...td(""), content: [p(text("2", "bold"))] })),
      bullets(item("하나"), item("둘")),
      { type: "blockquote", content: [p("끝")] },
      p(),
    ]);
    expect(await taskCount()).toBe(1);
  });

  it("read from any line and given back to it leaves the 노트 as it was", async () => {
    const { tool, noteOf, blocksOf } = await agent();
    const target = await noteOf([p("대상")], "회의록 [새]");
    const other = await noteOf([p("다른 대상")], "회의록 [새]");
    const wiki = (noteId: string): DocNode => ({ type: "wikiLink", attrs: { target: "회의록 새", noteId } });
    const href = "https://example.com/a_(b)";
    const link = {
      type: "link",
      attrs: { href, target: "_blank", rel: "noopener noreferrer nofollow", class: null, title: null },
    };
    const image = { src: "https://example.com/a.png", alt: "그림", title: null, width: null, height: null };
    const blocks: DocNode[] = [
      { type: "heading", attrs: { level: 2 }, content: [text("1. 개요")] },
      p("앞 ", text("굵게", "bold"), " ", { ...text("설계"), marks: [link] }, br, wiki(target), text("a*b*", "italic")),
      p("## 제목이 아니다"),
      p("- 목록이 아니다", br, br, "`코드`가 아니다"),
      p({ type: "image", attrs: image }),
      p("12. 24. 회의 snake_case zk-note#12"),
      bullets(item("- 항목", true), { ...item("1. 둘"), content: [p("1. 둘"), p(wiki(other))] }),
      tableOf(tr(th("- 가 | 나")), tr(td("")), tr(td("1. #"))),
      { type: "codeBlock", attrs: { language: "ts" }, content: [text("a * b * c\n\n# d")] },
    ];
    const note = await noteOf(blocks);

    const { lines, version } = await tool("read_note", { note });
    expect(lines.map(({ text }: { text: string }) => text)).toEqual([
      "1. 개요",
      "앞 **굵게** [설계](<https://example.com/a_(b)>)\n[[회의록 새]]*a\\*b\\**",
      "\\## 제목이 아니다",
      "\\- 목록이 아니다<br><br>\\`코드\\`가 아니다",
      "![그림](https://example.com/a.png)",
      "12. 24. 회의 snake_case zk-note#12",
      "\\- 항목",
      "1\\. 둘",
      "[[회의록 새]]",
      "- 가 | 나",
      "",
      "1. #",
      "a * b * c\n\n# d",
    ]);
    const edits = lines.map(({ line, text }: { line: number; text: string }) => ({ line, text, to: { text } }));
    await tool("edit_note", { note, version, edits });

    expect(await blocksOf(note)).toEqual(blocks);
  });

  it("changes the kind of a line it says is another, line by line, each keeping its number", async () => {
    const { tool, noteOf, blocksOf } = await agent();
    const heading = (level: number, value: string): DocNode => ({
      type: "heading",
      attrs: { level },
      content: [text(value)],
    });
    const note = await noteOf([
      p("## 제목"),
      p("- 하나"),
      p("- 둘"),
      p("---"),
      heading(2, "작게"),
      bullets(item("여권"), item("약", true)),
    ]);

    const { lines, version } = await tool("read_note", { note });
    const to = ["## 제목", "- 하나", "- [ ] 둘", "---", "### 작게", "- [x] 여권", "- 약"];
    const edits = to.map((text, i) => ({ line: i + 1, text: lines[i].text, to: { text } }));
    await tool("edit_note", { note, version, edits });

    expect(await blocksOf(note)).toEqual([
      heading(2, "제목"),
      bullets(item("하나"), item("둘", false)),
      { type: "horizontalRule" },
      heading(3, "작게"),
      bullets(item("여권", true), item("약")),
    ]);
    expect((await tool("read_note", { note })).lines).toHaveLength(7);
  });
});

describe("a table", () => {
  const PRS = { header: ["날짜", "PR", "상태"], rows: [["12-24", "#132", ""]] };
  const prTable = (...more: DocNode[]) =>
    tableOf(tr(th("날짜"), th("PR"), th("상태")), tr(td("12-24"), td("#132"), td("")), ...more);

  it("goes in at the end, its cells read as lines that edit_note fills, and is undone", async () => {
    const { tool, noteOf, blocksOf } = await agent();
    const before = [p(text("머리말", "bold")), p()];
    const note = await noteOf(before);

    const request = {
      note,
      version: 2,
      lines: [{ text: "표 앞" }, { table: PRS }, { table: { header: ["빈 표"], rows: [] } }],
    };
    expect(await tool("append_note", request)).toEqual({ version: 3, alreadyApplied: false });
    expect(await tool("append_note", request)).toEqual({ version: 3, alreadyApplied: true });
    expect(await blocksOf(note)).toEqual([before[0], p("표 앞"), prTable(), tableOf(tr(th("빈 표"))), p()]);

    const { lines } = await tool("read_note", { note });
    expect(lines.slice(2, 9)).toEqual([
      { line: 3, kind: "paragraph", text: "날짜", cell: { table: 1, row: 1, column: 1, header: true } },
      { line: 4, kind: "paragraph", text: "PR", cell: { table: 1, row: 1, column: 2, header: true } },
      { line: 5, kind: "paragraph", text: "상태", cell: { table: 1, row: 1, column: 3, header: true } },
      { line: 6, kind: "paragraph", text: "12-24", cell: { table: 1, row: 2, column: 1 } },
      { line: 7, kind: "paragraph", text: "#132", cell: { table: 1, row: 2, column: 2 } },
      { line: 8, kind: "paragraph", text: "", cell: { table: 1, row: 2, column: 3 } },
      { line: 9, kind: "paragraph", text: "빈 표", cell: { table: 2, row: 1, column: 1, header: true } },
    ]);

    await tool("edit_note", { note, version: 3, edits: [{ line: 8, text: "", to: { text: "머지됨" } }] });
    const filled = tableOf(tr(th("날짜"), th("PR"), th("상태")), tr(td("12-24"), td("#132"), td("머지됨")));
    expect((await blocksOf(note))[2]).toEqual(filled);
    await tool("undo_note_edit", { note, version: 4, edit: 3 });
    expect(await blocksOf(note)).toEqual(before);
  });

  it("starts a 노트 made with one, whose lines are numbered cell by cell", async () => {
    const { tool, blocksOf } = await agent();
    const request = { title: "지표", lines: [{ table: PRS }, { text: "끝" }] };

    const { note, version } = await tool("create_note", request);
    expect(await tool("create_note", request)).toMatchObject({ note, alreadyApplied: true });
    await tool("edit_note", { note, version, edits: [{ line: 7, text: "끝", to: { text: "맺음" } }] });

    expect(await blocksOf(note)).toEqual([prTable(), p("맺음"), p()]);
  });

  it("reads Markdown in a cell, but no blocks: a dash or a number starts no list there", async () => {
    const { tool, blocksOf } = await agent();

    const { note } = await tool("create_note", {
      title: "표",
      lines: [{ table: { header: ["**가** | 나"], rows: [["- `a`\n둘째"], ["1. \\*b*"]] } }],
    });

    const [table] = await blocksOf(note);
    const cells = table.content!.map((row) => row.content![0].content);
    expect(cells).toEqual([
      [p(text("가", "bold"), " | 나")],
      [p("- ", text("a", "code"), { type: "hardBreak" }, "둘째")],
      [p("1. *b*")],
    ]);
  });

  it("takes the place of chosen paragraphs, everything else as stored", async () => {
    const { t, me, tool, noteOf, blocksOf, myTask } = await agent();
    const { attachment } = await seedAttachment(t, me, await noteOf([p()], "다른 노트"));
    const task = await myTask("장보기");
    const before = [
      p(text("굵게", "bold")),
      boxes(box(task)),
      { type: "attachment", attrs: { attachmentId: attachment } },
      { type: "paragraph", attrs: { kept: "as is" } },
    ];
    const after = [p("12-24 #132"), bullets(li(p("불릿")))];
    const blocks = [...before, p("12-24 ", text("#132", "bold")), p(), p("상태 없음"), ...after];
    const note = await noteOf(blocks);
    const lines = [
      { line: 5, text: "12-24 **#132**" },
      { line: 6, text: "" },
      { line: 7, text: "상태 없음" },
    ];

    const request = { note, version: 2, lines, table: PRS };
    expect(await tool("turn_note_lines_into_table", request)).toEqual({ version: 3, alreadyApplied: false });
    expect(await tool("turn_note_lines_into_table", request)).toEqual({ version: 3, alreadyApplied: true });
    expect(JSON.stringify(await blocksOf(note))).toBe(JSON.stringify([...before, prTable(), ...after]));

    await tool("undo_note_edit", { note, version: 3, edit: 3 });
    expect(await blocksOf(note)).toEqual(blocks);
  });

  it("takes the place of nothing but paragraphs that follow one another", async () => {
    const { t, me, tool, noteOf, save, blocksOf, myTask } = await agent();
    const { attachment } = await seedAttachment(t, me, await noteOf([p()], "다른 노트"));
    const task = await myTask("장보기");
    const blocks = [
      p("하나"),
      p("둘"),
      p("셋"),
      bullets(li(p("불릿"), p("딸린 문단"))),
      p("넷"),
      boxes(box(task)),
      p("다섯"),
      { type: "attachment", attrs: { attachmentId: attachment } },
      p({ type: "image", attrs: { src: "https://example.com/a.png" } }),
      { type: "blockquote", content: [p("인용")] },
      prTable(),
      { type: "heading", attrs: { level: 1 }, content: [text("제목")] },
    ];
    const note = await noteOf(blocks);
    const { lines } = await tool("read_note", { note });
    const at = (...numbers: number[]) => numbers.map((line) => ({ line, text: lines[line - 1].text }));
    const turn = (chosen: object[], table: object = PRS) =>
      tool("turn_note_lines_into_table", { note, version: 2, lines: chosen, table });

    const notOne = /is not a paragraph on its own/;
    const bad: [object[], RegExp][] = [
      [at(1, 3), /right after/],
      [at(2, 1), /right after/],
      [at(1, 1), /right after/],
      [at(3, 4), notOne],
      [at(5), notOne],
      [at(6, 7), notOne],
      [at(8, 9), notOne],
      [at(10), /holds an image/],
      [at(11), notOne],
      [at(12), notOne],
      [at(18), notOne],
      [[{ line: 1, text: "둘" }], /does not read as/],
      [[{ line: 99, text: "" }], /not in the note/],
      [[], /lines is empty/],
    ];
    for (const [chosen, why] of bad) await expect(turn(chosen)).rejects.toThrow(why);
    await expect(turn(at(1), { header: ["가"], rows: [] })).rejects.toThrow(/rows is empty/);
    await expect(turn(at(1), { header: ["가", "나"], rows: [["하나"]] })).rejects.toThrow(/rows\[0\] has 1 cells/);
    expect(await blocksOf(note)).toEqual(blocks);

    await save(note, 2, [p("오너가 고침")]);
    await expect(turn(at(1))).rejects.toThrow(STALE);
  });

  it("grows by rows at its end, found by any line in it, everything else as stored", async () => {
    const { tool, noteOf, save, blocksOf } = await agent();
    const styled = tr(
      { ...td("12-24"), attrs: { colspan: 1, rowspan: 1, colwidth: [120], align: "center" } },
      td("#132"),
      td(""),
    );
    const first = tableOf(tr(th("날짜"), th("PR"), th("상태")), styled);
    const note = await noteOf([prTable(), p("사이"), first, p("끝")]);
    const { lines } = await tool("read_note", { note });
    const inSecond = lines.find(
      (line: { cell?: { table: number; row: number } }) => line.cell?.table === 2 && line.cell.row === 2,
    );

    const request = {
      note,
      version: 2,
      table: { line: inSecond.line, text: inSecond.text },
      rows: [
        ["12-25", "#133", "머지됨"],
        ["12-26", "", ""],
      ],
    };
    expect(await tool("add_note_table_rows", request)).toEqual({ version: 3, alreadyApplied: false });
    expect(await tool("add_note_table_rows", request)).toEqual({ version: 3, alreadyApplied: true });

    const added = [tr(td("12-25"), td("#133"), td("머지됨")), tr(td("12-26"), td(""), td(""))];
    const grown = [prTable(), p("사이"), { ...first, content: [...first.content!, ...added] }, p("끝")];
    expect(JSON.stringify(await blocksOf(note))).toBe(JSON.stringify(grown));

    await save(note, 3, [...grown, p("오너의 줄")]);
    expect(await tool("add_note_table_rows", request)).toEqual({ version: 3, alreadyApplied: true });
    await expect(tool("add_note_table_rows", { ...request, rows: [["a", "b", "c"]] })).rejects.toThrow(STALE);
    await tool("add_note_table_rows", { note, version: 4, table: { line: 1, text: "날짜" }, rows: [["a", "b", "c"]] });
    await tool("undo_note_edit", { note, version: 5, edit: 5 });
    expect(await blocksOf(note)).toEqual([...grown, p("오너의 줄")]);
  });

  it("goes on with a column of headers, not with a row of them", async () => {
    const { tool, noteOf, blocksOf } = await agent();
    const onlyHeader = tableOf(tr(th("가"), th("나")));
    const sideHeaders = tableOf(tr(th(""), th("합계")), tr(th("1월"), td("3")));
    const note = await noteOf([onlyHeader, sideHeaders]);

    await tool("add_note_table_rows", { note, version: 2, table: { line: 1, text: "가" }, rows: [["1", "2"]] });
    await tool("add_note_table_rows", { note, version: 3, table: { line: 5, text: "" }, rows: [["2월", "4"]] });

    expect(await blocksOf(note)).toEqual([
      tableOf(...onlyHeader.content!, tr(td("1"), td("2"))),
      tableOf(...sideHeaders.content!, tr(th("2월"), td("4"))),
    ]);
  });

  it("takes no row that does not fit its columns, or that merged cells leave in doubt", async () => {
    const { tool, noteOf, blocksOf } = await agent();
    const wide = { ...td("합친 칸"), attrs: { colspan: 2, rowspan: 1, colwidth: null, align: null } };
    const tall = { ...td("세로"), attrs: { colspan: 1, rowspan: 2, colwidth: null, align: null } };
    const blocks = [p("글"), prTable(), tableOf(tr(th("가"), th("나")), tr(wide)), tableOf(tr(tall, td("a")), tr(td("b")))];
    const note = await noteOf(blocks);
    const add = (line: number, value: string, rows: string[][]) =>
      tool("add_note_table_rows", { note, version: 2, table: { line, text: value }, rows });

    await expect(
      add(2, "날짜", [
        ["a", "b", "c"],
        ["a", "b"],
      ]),
    ).rejects.toThrow(/rows\[1\] has 2 cells and the table 3 columns/);
    await expect(add(2, "날짜", [["a", "b", "c", "d"]])).rejects.toThrow(/rows\[0\] has 4 cells/);
    await expect(add(2, "날짜", [])).rejects.toThrow(/rows is empty/);
    await expect(add(2, "PR", [["a", "b", "c"]])).rejects.toThrow(/does not read as/);
    await expect(add(1, "글", [["a"]])).rejects.toThrow(/not in a table/);
    await expect(add(8, "가", [["a", "b"]])).rejects.toThrow(/merged cells/);
    await expect(add(11, "세로", [["a", "b"]])).rejects.toThrow(/merged cells/);
    expect(await blocksOf(note)).toEqual(blocks);
  });

  it("takes as many cells at a time as it may, and no more", async () => {
    const { asMe, tool } = await agent();
    const row = (length: number, value = "") => Array.from({ length }, () => value);
    const rows = (length: number, columns = 1) => Array.from({ length }, () => row(columns));
    const make = (title: string, table: object) => tool("create_note", { title, lines: [{ text: "앞" }, { table }] });
    const bad: [object, RegExp][] = [
      [{ header: [], rows: [] }, /lines\[1\]\.table: the header is empty/],
      [{ header: row(TABLE_COLUMNS_MAX + 1), rows: [] }, /the header has \d+ cells/],
      [{ header: ["가"], rows: rows(TABLE_ROWS_MAX + 1) }, /rows are more than/],
      [{ header: ["가".repeat(CELL_TEXT_MAX + 1)], rows: [] }, /header cell is longer/],
      [{ header: ["가"], rows: [["나"], ["가".repeat(CELL_TEXT_MAX + 1)]] }, /rows\[1\] has a cell longer/],
      [{ header: ["가"], rows: [["나", "다"]] }, /rows\[0\] has 2 cells/],
    ];
    for (const [table, why] of bad) await expect(make("표", table)).rejects.toThrow(why);
    expect(await asMe.query(api.notes.list, {})).toEqual([]);

    const { note, version } = await make("표", {
      header: row(TABLE_COLUMNS_MAX),
      rows: rows(TABLE_ROWS_MAX, TABLE_COLUMNS_MAX),
    });
    await tool("add_note_table_rows", {
      note,
      version,
      table: { line: 2, text: "" },
      rows: rows(TABLE_ROWS_MAX, TABLE_COLUMNS_MAX),
    });
    const last = 1 + (1 + 2 * TABLE_ROWS_MAX) * TABLE_COLUMNS_MAX;
    expect((await tool("read_note", { note, fromLine: last })).lines[0].cell).toEqual({
      table: 1,
      row: 1 + 2 * TABLE_ROWS_MAX,
      column: TABLE_COLUMNS_MAX,
    });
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
    await tool("edit_note", {
      note,
      version: 2,
      edits: [{ line: 1, text: "하나 [[대상]]<strong> 끝</strong>", to: { task } }],
    });
    expect((await indexes(note)).links).toEqual([]);

    expect((await tool("read_note", { note })).agentEdits).toEqual([{ version: 3, author: "제로", at: expect.any(String) }]);
    const undo = { note, version: 3, edit: 3 };
    expect(await tool("undo_note_edit", undo)).toEqual({ restored: true, version: 4, alreadyApplied: false });
    expect(await tool("undo_note_edit", undo)).toEqual({ restored: true, version: 4, alreadyApplied: true });

    expect(await blocksOf(note)).toEqual(blocks);
    expect(await indexes(note)).toEqual(before);
    expect(await t.run(async (ctx) => (await ctx.db.get(task))?.title)).toBe("장보기");
  });

  it("does not take a renamed 태그 for an edit, and puts back the new name", async () => {
    const { t, asMe, tool, noteOf, blocksOf } = await agent();
    const note = await noteOf([p("하나 #여행")]);
    await append(tool, note, 2, "둘");
    await asMe.mutation(api.tags.rename, { from: "여행", to: "휴가" });
    await append(tool, note, 4, "셋");
    expect(await blocksOf(note)).toEqual([p("하나 #휴가"), p("둘"), p("셋")]);

    expect(await tool("undo_note_edit", { note, version: 5, edit: 3 })).toMatchObject({ restored: true });

    expect(await blocksOf(note)).toEqual([p("하나 #휴가")]);
    expect(await t.run(async (ctx) => (await ctx.db.query("notes").collect()).length)).toBe(1);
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
  const logged = (["log", "info", "warn", "error", "debug"] as const).map((name) =>
    vi.spyOn(console, name).mockImplementation(() => {}),
  );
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
  await refused("append_note", { note, version: 2, lines: [{ table: { header: [task], rows: [[task, task]] } }] });
  const table = { header: [task], rows: [[task]] };
  await refused("turn_note_lines_into_table", { note, version: 2, lines: [{ line: 1, text: "일급비밀" }], table });
  await refused("add_note_table_rows", { note, version: 2, table: { line: 1, text: task }, rows: [[task]] });
  await refused("read_note", { note: "일급비밀 제목" });
  await t.run(async (ctx) => {
    const body = await ctx.db
      .query("noteBodies")
      .withIndex("by_note", (q) => q.eq("noteId", note))
      .unique();
    await ctx.db.patch(body!._id, { doc: "일급비밀 깨진 본문" });
  });
  await refused("read_note", { note });

  expect(errors).toHaveLength(12);
  const written = JSON.stringify([errors, logged.map((spy) => spy.mock.calls)]);
  expect(written).not.toContain("일급비밀");
});
