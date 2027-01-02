/// <reference types="vite/client" />
/**
 * What an agent that writes in every day's 노트 does (zk-note#221, ADR-0030):
 * it gets the 데일리 노트 of a day and puts lines at the top of a 노트, through
 * POST /mcp, while the 소유자 writes in the same 노트 from a device.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";
import { agent, paragraph as p, seedAttachment, textNode as text } from "./fixtures.test.ts";
import { BODY_MAX_BYTES, type DocNode } from "./noteDoc.ts";

const DAY = "2026-12-25";
const HANJA = "오늘의 한자: 學";

afterEach(() => {
  vi.useRealTimers();
});

const docOf = (...content: DocNode[]) => JSON.stringify({ type: "doc", content });
const box = (taskId: string): DocNode => ({ type: "taskItem", attrs: { taskId }, content: [p()] });
const boxes = (...items: DocNode[]): DocNode => ({ type: "taskList", content: items });
const list = (type: string, ...lines: string[]): DocNode => ({
  type,
  content: lines.map((line) => ({ type: "listItem", content: [p(line)] })),
});

type Setup = Awaited<ReturnType<typeof agent>>;

const openInApp = ({ asMe }: Setup, date = DAY) =>
  asMe.mutation(api.dailyNotes.open, { date, leaveInTrash: true, withTemplate: true });
/** As the app sends what was written out of the server's reach. */
const sendBody = ({ asMe }: Setup, noteId: Id<"notes">, baseVersion: number, doc: string) =>
  asMe.mutation(api.notes.applyBody, {
    key: `k${baseVersion}`,
    noteId,
    title: DAY,
    baseVersion,
    doc,
    saveKey: `s${baseVersion}`,
  });
const titles = async ({ asMe }: Setup) => (await asMe.query(api.notes.list, {})).map(({ title }) => title);

async function makeTemplate({ asMe }: Setup, ...content: DocNode[]): Promise<void> {
  const templateId = await asMe.mutation(api.noteTemplates.create, { name: "하루" });
  await asMe.mutation(api.noteTemplates.save, { templateId, doc: docOf(...content) });
  await asMe.mutation(api.noteTemplates.setForDaily, { templateId });
}
const unmade = (title: string): DocNode => ({
  type: "taskItem",
  attrs: { checked: false, taskId: null },
  content: [p(title)],
});

describe("open_daily_note", () => {
  it("makes the one 노트 of the day, which the app then opens", async () => {
    const setup = await agent();
    const { tool } = setup;

    const made = await tool("open_daily_note", { date: DAY });

    expect(made).toEqual({ note: made.note, title: DAY, date: DAY, version: 1, created: true });
    expect(await openInApp(setup)).toBe(made.note);
    expect(await tool("open_daily_note", { date: DAY })).toEqual({ ...made, created: false });
    expect(await titles(setup)).toEqual([DAY]);
  });

  it("gives the one the app made, at the version it is at", async () => {
    const setup = await agent();
    const note = await openInApp(setup);
    await setup.save(note, 1, [p("내가 쓴 글")]);

    expect(await setup.tool("open_daily_note", { date: DAY })).toMatchObject({ note, version: 2, created: false });
    expect(await setup.blocksOf(note)).toEqual([p("내가 쓴 글")]);
  });

  it("ends with one 노트 when the app opens the day together", async () => {
    const setup = await agent();
    await makeTemplate(setup, p("오늘"), boxes(unmade("물 마시기")));

    const [note, got] = await Promise.all([openInApp(setup), setup.tool("open_daily_note", { date: DAY })]);

    expect(got.note).toBe(note);
    expect(await setup.taskCount()).toBe(1);
  });

  it("starts it as the app does, from the 템플릿 and with 태스크 that bear no agent's name", async () => {
    const setup = await agent();
    await makeTemplate(setup, p("{{날짜}} {{요일}}"), boxes(unmade("물 마시기")));

    const { note, version } = await setup.tool("open_daily_note", { date: DAY });
    const inApp = await openInApp(setup, "2026-12-26");

    const tasks = await setup.asMe.query(api.tasks.list, {});
    const taskIn = (noteId: string) => tasks.find(({ linkedNoteId }) => linkedNoteId === noteId)!;
    expect(version).toBe(2);
    expect(await setup.blocksOf(note)).toEqual([p("2026-12-25 금요일"), boxes(box(taskIn(note)._id))]);
    expect(await setup.blocksOf(inApp)).toEqual([p("2026-12-26 토요일"), boxes(box(taskIn(inApp)._id))]);
    expect(taskIn(note).createdBy).toBeUndefined();
  });

  it("leaves one in the 휴지통 there, makes no second, and says how to bring it back", async () => {
    const setup = await agent();
    const { tool, asMe } = setup;
    const note = await openInApp(setup);
    await asMe.mutation(api.notes.trash, { noteId: note });

    await expect(tool("open_daily_note", { date: DAY })).rejects.toThrow(
      new RegExp(`${note}.*in the trash.*Nothing was made.*Ask the owner.*trash_notes`, "u"),
    );

    expect(await asMe.query(api.notes.trashed, {})).toHaveLength(1);
    expect(await titles(setup)).toEqual([]);
    await tool("trash_notes", { notes: [note], restore: true });
    expect(await tool("open_daily_note", { date: DAY })).toMatchObject({ note, created: false });
  });

  it.each(["2026-1-3", "2026-02-30", "오늘", ""])("refuses %j, and does not repeat it", async (date) => {
    const { tool } = await agent();

    await expect(tool("open_daily_note", { date })).rejects.toThrow(/^date must be a date, YYYY-MM-DD$/u);
  });

  it("is where create_note and rename_note point for a title that is a date alone", async () => {
    const { tool, noteOf } = await agent();
    const note = await noteOf([p("글")]);

    await expect(tool("create_note", { title: DAY })).rejects.toThrow(/Nothing was made\. Call open_daily_note/u);
    await expect(tool("rename_note", { note, title: DAY })).rejects.toThrow(/open_daily_note/u);
  });
});

describe("prepend_note", () => {
  it("puts texts, 태스크 and a table on top, and leaves every line there was as it is", async () => {
    const setup = await agent();
    const { t, me, tool, noteOf, blocksOf, myTask } = setup;
    const task = await myTask("장보기");
    const target = await noteOf([p("대상")], "대상");
    const { attachment: attachmentId } = await seedAttachment(t, me, target);
    const had: DocNode[] = [
      {
        type: "paragraph",
        content: [
          { ...text("굵은 빨강"), marks: [{ type: "bold" }], color: "red" },
          { type: "wikiLink", attrs: { noteId: target, target: "대상" } },
        ],
      },
      { type: "attachment", attrs: { attachmentId } },
      p(),
    ];
    const note = await noteOf(had);

    const lines = [{ text: `## ${HANJA}\n\n- 뜻: 배울 학` }, { task }, { table: { header: ["음"], rows: [["학"]] } }];
    expect(await tool("prepend_note", { note, version: 2, lines })).toEqual({ version: 3, alreadyApplied: false });

    const blocks = await blocksOf(note);
    expect(blocks.map(({ type }) => type)).toEqual([
      ...["heading", "bulletList", "taskList", "table"],
      ...["paragraph", "attachment", "paragraph"],
    ]);
    expect(blocks.slice(4)).toEqual(had);
    expect(blocks[2]).toEqual(boxes(box(task)));
    expect(await setup.indexes(note)).toMatchObject({ tasks: [task], attachments: [attachmentId], linkedNoteIds: [target] });
  });

  it("leaves an empty 노트 its one empty line, at the end", async () => {
    const { tool, asMe, blocksOf } = await agent();
    const note = await asMe.mutation(api.notes.create, { title: "빈 노트" });

    await tool("prepend_note", { note, version: 1, lines: [{ text: HANJA }] });

    expect(await blocksOf(note)).toEqual([p(HANJA), p()]);
  });

  it.each([
    ["bulletList", "- 하나"],
    ["orderedList", "1. 하나"],
  ])("keeps a new %s apart from the one the 노트 starts with", async (type, markdown) => {
    const { tool, noteOf, blocksOf } = await agent();
    const had = list(type, "있던 것");
    const note = await noteOf([had]);

    await tool("prepend_note", { note, version: 2, lines: [{ text: markdown }] });

    const blocks = await blocksOf(note);
    expect(blocks.map((block) => block.type)).toEqual([type, type]);
    expect(blocks[1]).toEqual(had);
  });

  it("keeps 태스크 and tables apart from those the 노트 starts with", async () => {
    const { tool, noteOf, blocksOf, myTask } = await agent();
    const [first, second] = [await myTask("있던 것"), await myTask("새것")];
    const note = await noteOf([boxes(box(first))]);

    await tool("prepend_note", { note, version: 2, lines: [{ task: second }] });
    expect(await blocksOf(note)).toEqual([boxes(box(second)), boxes(box(first))]);

    const table = { header: ["가"], rows: [["나"]] };
    await tool("prepend_note", { note, version: 3, lines: [{ table }] });
    await tool("prepend_note", { note, version: 4, lines: [{ table }] });
    expect((await blocksOf(note)).map(({ type }) => type)).toEqual(["table", "table", "taskList", "taskList"]);
  });

  it("adds once when sent again, and is refused at a version that has passed", async () => {
    const { tool, noteOf, blocksOf, save } = await agent();
    const note = await noteOf([p("글")]);
    const request = { note, version: 2, lines: [{ text: HANJA }] };
    await tool("prepend_note", request);

    expect(await tool("prepend_note", request)).toEqual({ version: 3, alreadyApplied: true });
    // The same lines for the end are another request.
    await expect(tool("append_note", request)).rejects.toThrow(/changed after you read it/u);
    await save(note, 3, [p("오너가 고친 글")]);
    await expect(tool("prepend_note", { ...request, version: 3 })).rejects.toThrow(/changed after you read it/u);
    expect(await blocksOf(note)).toEqual([p("오너가 고친 글")]);
  });

  it("is listed among agentEdits and taken back by undo_note_edit", async () => {
    const { tool, noteOf, blocksOf } = await agent();
    const had = [list("bulletList", "있던 것"), p()];
    const note = await noteOf(had);
    const { version } = await tool("prepend_note", { note, version: 2, lines: [{ text: "- 하나" }] });
    expect((await tool("read_note", { note })).agentEdits).toMatchObject([{ version, author: "제로" }]);

    await tool("undo_note_edit", { note, version, edit: version });

    expect(await blocksOf(note)).toEqual(had);
  });

  it("refuses no lines, a 태스크 there is not, and more than a body holds", async () => {
    const { tool, noteOf, blocksOf } = await agent();
    const note = await noteOf([p("글")]);

    await expect(tool("prepend_note", { note, version: 2, lines: [] })).rejects.toThrow(/lines is empty/u);
    await expect(tool("prepend_note", { note, version: 2, lines: [{ task: "없는#1" }] })).rejects.toThrow(
      /task not found\. Nothing was changed/u,
    );
    await expect(
      tool("prepend_note", { note, version: 2, lines: [{ text: "가".repeat(BODY_MAX_BYTES / 3) }] }),
    ).rejects.toThrow(/too large/u);
    expect(await blocksOf(note)).toEqual([p("글")]);
  });
});

describe("a day written in out of the server's reach while an agent writes in it", () => {
  const WRITTEN = "밖에서 쓴 글";

  const start = async (...template: DocNode[]) => {
    const setup = await agent();
    if (template.length > 0) {
      await makeTemplate(setup, ...template);
    }
    const { note, version } = await setup.tool("open_daily_note", { date: DAY });
    const made = await setup.tool("prepend_note", { note, version, lines: [{ text: HANJA }] });
    return { ...setup, setup, note: note as Id<"notes">, version: made.version as number };
  };
  const bodyOf = ({ asMe }: Setup, noteId: Id<"notes">) => asMe.query(api.notes.getBody, { noteId });

  it("has both in the one 노트, the agent's on top", async () => {
    const { setup, note, version } = await start();
    expect(await openInApp(setup)).toBe(note);

    const sent = await sendBody(setup, note, 1, docOf(p(WRITTEN), p()));

    // The version before the one that is there now, so that the editor takes that in.
    expect(sent).toEqual({ status: "saved", version: version + 1 });
    const body = await bodyOf(setup, note);
    expect(body).toEqual({ doc: docOf(p(HANJA), p(WRITTEN), p()), version: version + 2 });
    expect(await titles(setup)).toEqual([DAY]);
  });

  it("goes on taking what is written before the device has seen it", async () => {
    const { setup, note } = await start();
    const first = await sendBody(setup, note, 1, docOf(p(WRITTEN)));
    const base = (first as { version: number }).version;

    const second = await sendBody(setup, note, base, docOf(p(`${WRITTEN} 더`)));

    expect(second).toEqual({ status: "saved", version: base + 2 });
    expect((await bodyOf(setup, note)).doc).toBe(docOf(p(HANJA), p(`${WRITTEN} 더`)));
    expect(await titles(setup)).toEqual([DAY]);
  });

  it("is answered the same when the same edit comes again", async () => {
    const { setup, note } = await start();
    const sent = await sendBody(setup, note, 1, docOf(p(WRITTEN)));
    const body = await bodyOf(setup, note);

    expect(await sendBody(setup, note, 1, docOf(p(WRITTEN)))).toEqual(sent);
    expect(await bodyOf(setup, note)).toEqual(body);
  });

  it("takes the place of the 템플릿 and its 태스크, and not of what the agent put in", async () => {
    const { setup, note, tool, version } = await start(p("오늘"), boxes(unmade("물 마시기")), p("끝"));
    const { id: task } = await tool("create_task", { title: "봇이 넣은 태스크" });
    await tool("append_note", { note, version, lines: [{ task }] });

    expect(await sendBody(setup, note, 1, docOf(p(WRITTEN)))).toMatchObject({ status: "saved" });

    expect((await bodyOf(setup, note)).doc).toBe(docOf(p(HANJA), p(WRITTEN), boxes(box(task))));
    expect((await setup.asMe.query(api.tasks.list, {})).map(({ title }) => title)).toEqual(["봇이 넣은 태스크"]);
    expect(await titles(setup)).toEqual([DAY]);
  });

  it("goes into a 충돌 사본 once the 소유자 has written on the 템플릿 from elsewhere", async () => {
    const { setup, note, version, save, blocksOf } = await start(p("오늘"));
    const theirs = [p(HANJA), p("오늘"), p("다른 기기에서 쓴 글")];
    await save(note, version, theirs);

    expect(await sendBody(setup, note, 1, docOf(p(WRITTEN)))).toMatchObject({ status: "copied" });

    expect(await blocksOf(note)).toEqual(theirs);
  });

  it("answers a plain save sent again as saved, with no 충돌 사본", async () => {
    const { setup, note, save } = await start();
    const sent = await save(note, 1, [p(WRITTEN)]);

    expect(await save(note, 1, [p(WRITTEN)])).toEqual(sent);
    expect(await titles(setup)).toEqual([DAY]);
  });

  it.each([
    ["태스크", boxes(unmade("물 마시기"))],
    ["항목", list("bulletList", "물 마시기")],
  ])("keeps what the agent put after the %s the 템플릿 ends in", async (_, last) => {
    const { setup, note, tool, version } = await start(p("오늘"), last);
    const { id: task } = await tool("create_task", { title: "봇이 넣은 태스크" });
    await tool("append_note", { note, version, lines: [{ text: "- 봇의 항목" }, { task }] });
    const more = [list("bulletList", "봇의 항목"), boxes(box(task))];

    expect(await sendBody(setup, note, 1, docOf(p(WRITTEN)))).toMatchObject({ status: "saved" });

    const blocks = await setup.blocksOf(note);
    expect(blocks.slice(0, 2)).toEqual([p(HANJA), p(WRITTEN)]);
    expect(blocks.slice(2).map(({ type }) => type)).toEqual(more.map(({ type }) => type));
    expect(JSON.stringify(blocks)).toContain("봇의 항목");
    expect(JSON.stringify(blocks)).not.toContain("물 마시기");
    expect(await titles(setup)).toEqual([DAY]);
  });

  it("takes back by the version an agent was given that change and those after it, and no other", async () => {
    const { setup, note, tool, version, blocksOf } = await start(p("오늘"));
    const second = await tool("append_note", { note, version, lines: [{ text: "둘째" }] });
    const sent = await sendBody(setup, note, 1, docOf(p(WRITTEN)));
    await sendBody(setup, note, (sent as { version: number }).version, docOf(p(`${WRITTEN} 더`)));
    const now = (await bodyOf(setup, note)).version;

    const undone = await tool("undo_note_edit", { note, version: now, edit: second.version });
    expect(undone).toMatchObject({ restored: true });
    expect(await blocksOf(note)).toEqual([p(HANJA), p(`${WRITTEN} 더`)]);

    await tool("undo_note_edit", { note, version: undone.version, edit: version });
    expect(await blocksOf(note)).toEqual([p(`${WRITTEN} 더`)]);
    expect(await titles(setup)).toEqual([DAY]);
  });

  it("can have the agent's lines taken back after, and the request that made them is still known", async () => {
    const { setup, note, tool, version } = await start();
    await sendBody(setup, note, 1, docOf(p(WRITTEN)));
    const now = (await bodyOf(setup, note)).version;

    const again = { note, version: version - 1, lines: [{ text: HANJA }] };
    expect(await tool("prepend_note", again)).toEqual({ version, alreadyApplied: true });
    expect(await tool("undo_note_edit", { note, version: now, edit: now })).toMatchObject({ restored: true });

    expect((await bodyOf(setup, note)).doc).toBe(docOf(p(WRITTEN)));
  });
});

describe("a 노트 the 소유자 writes in while an agent adds to it", () => {
  const had = [p("첫 줄"), p("끝 줄"), p()];
  const start = async () => {
    const setup = await agent();
    return { ...setup, setup, note: await setup.noteOf(had) };
  };

  it("keeps lines put above and below around what was written on the version before", async () => {
    const { setup, note, tool, blocksOf } = await start();
    await tool("prepend_note", { note, version: 2, lines: [{ text: "위" }] });
    await tool("append_note", { note, version: 3, lines: [{ text: "아래" }] });

    expect(await sendBody(setup, note, 2, docOf(p("첫 줄 고침"), p("끝 줄"), p()))).toEqual({ status: "saved", version: 5 });

    expect(await blocksOf(note)).toEqual([p("위"), p("첫 줄 고침"), p("끝 줄"), p("아래"), p()]);
  });

  it("keeps no agent's change where one was taken back before", async () => {
    const { setup, note, tool, blocksOf } = await start();
    await tool("prepend_note", { note, version: 2, lines: [{ text: "위" }] });
    await tool("undo_note_edit", { note, version: 3, edit: 3 });

    expect(await sendBody(setup, note, 2, docOf(p("고침")))).toEqual({ status: "saved", version: 5 });

    const read = await tool("read_note", { note });
    expect(read.version).toBe(5);
    expect(read.agentEdits.map(({ version }: { version: number }) => version)).toEqual([4, 3]);
    expect(await blocksOf(note)).toEqual([p("고침")]);
  });

  it("goes on with the list the 노트 ends in, around what was written in it", async () => {
    const setup = await agent();
    const { tool, noteOf, blocksOf } = setup;
    const note = await noteOf([list("bulletList", "하나")]);
    await tool("append_note", { note, version: 2, lines: [{ text: "- 봇" }] });

    await sendBody(setup, note, 2, docOf(list("bulletList", "하나", "둘")));

    expect((await blocksOf(note)).map(({ content }) => content!.length)).toEqual([3]);
  });

  it("makes a 충돌 사본 when the agent changed a line that was there", async () => {
    const { setup, note, tool, blocksOf } = await start();
    await tool("prepend_note", { note, version: 2, lines: [{ text: "위" }] });
    await tool("edit_note", { note, version: 3, edits: [{ line: 2, text: "첫 줄", to: { text: "봇이 고친 줄" } }] });

    expect(await sendBody(setup, note, 2, docOf(p("첫 줄 고침")))).toMatchObject({ status: "copied" });

    expect(await blocksOf(note)).toEqual([p("위"), p("봇이 고친 줄"), p("끝 줄"), p()]);
  });

  it("makes a 충돌 사본 rather than a body too large to save", async () => {
    const { setup, note, tool, blocksOf } = await start();
    await tool("prepend_note", { note, version: 2, lines: [{ text: "위" }] });
    const overhead = docOf(p("")).length;
    const full = docOf(p("a".repeat(BODY_MAX_BYTES - overhead)));

    expect(await sendBody(setup, note, 2, full)).toMatchObject({ status: "copied" });

    expect(await blocksOf(note)).toEqual([p("위"), ...had]);
  });

  it("is in the 휴지통 untouched, and what was written in a 충돌 사본", async () => {
    const { setup, note, tool, asMe, blocksOf } = await start();
    await tool("prepend_note", { note, version: 2, lines: [{ text: "위" }] });
    await asMe.mutation(api.notes.trash, { noteId: note });

    expect(await sendBody(setup, note, 2, docOf(p("고침")))).toMatchObject({ status: "copied", isNoteGone: true });

    expect(await blocksOf(note)).toEqual([p("위"), ...had]);
  });
});
