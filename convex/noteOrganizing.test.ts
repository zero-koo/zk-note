/// <reference types="vite/client" />
/**
 * How an agent keeps 노트 in order (ADR-0040): titles, 태그, the 휴지통, and
 * finding by what those say. Driven through POST /mcp.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { AGENT_EDIT_RETENTION_MS } from "./agentEdits";
import { agent, paragraph as p, textNode as text } from "./fixtures.test";
import { TRASH_RETENTION_MS } from "./limits";
import type { DocNode } from "./noteDoc";
import { NOTES_AT_ONCE, RENAME_NOTE_LIMIT } from "./noteTools";

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-25T00:00:00Z") });
});
afterEach(() => {
  vi.useRealTimers();
});

const link = (noteId: Id<"notes">, target: string): DocNode => ({ type: "wikiLink", attrs: { noteId, target } });
const item = (...content: DocNode[]): DocNode => ({ type: "bulletList", content: [{ type: "listItem", content }] });

type Agent = Awaited<ReturnType<typeof agent>>;
const titlesOf = async (tool: Agent["tool"], args: Record<string, unknown>): Promise<string[]> =>
  (await tool("find_notes", args)).notes.map(({ title }: { title: string }) => title);

describe("rename_note", () => {
  it("changes the title as the app does: links follow, and giving back what it was undoes it", async () => {
    const { tool, noteOf, asMe } = await agent();
    const note = await noteOf([p("안건")], "회의");
    const other = await noteOf([p("앞 ", link(note, "회의"), " 뒤")], "가리키는 노트");

    const renamed = await tool("rename_note", { note, title: " 12월 회의 " });

    expect(renamed).toEqual({ note, title: "12월 회의", was: "회의", alreadyApplied: false });
    expect(await asMe.query(api.notes.linkTargets, { noteIds: [note] })).toEqual([{ noteId: note, title: "12월 회의" }]);
    expect((await tool("read_note", { note: other })).lines[0].text).toBe("앞 [[12월 회의]] 뒤");
    expect((await tool("read_note", { note })).agentChanges).toEqual([
      { kind: "title", from: "회의", to: "12월 회의", author: "제로", at: expect.any(String) },
    ]);
    expect(await tool("rename_note", { note, title: "12월 회의" })).toMatchObject({ alreadyApplied: true });

    await tool("rename_note", { note, title: renamed.was });
    expect((await tool("read_note", { note })).title).toBe("회의");
  });

  it("is refused a 데일리 노트, a title taken, a date, and one that is no line", async () => {
    const { tool, noteOf, asMe } = await agent();
    const note = await noteOf([p("x")], "회의");
    const taken = await noteOf([p("x")], "여행");
    const daily = await asMe.mutation(api.dailyNotes.open, { date: "2026-12-25" });

    await expect(tool("rename_note", { note: daily, title: "크리스마스" })).rejects.toThrow(/daily note keeps/);
    await expect(tool("rename_note", { note, title: "여행" })).rejects.toThrow(new RegExp(`Note ${taken} has this title`));
    await expect(tool("rename_note", { note, title: "2026-12-26" })).rejects.toThrow(/date alone/);
    await expect(tool("rename_note", { note, title: "  " })).rejects.toThrow(/title is empty/);
    await expect(tool("rename_note", { note, title: "한\n줄" })).rejects.toThrow(/one line/);
    expect((await tool("read_note", { note })).title).toBe("회의");
  });
});

describe("tag_notes", () => {
  it("writes 태그 at the end, on the line of 태그 when there is one, and indexes them", async () => {
    const { tool, noteOf, blocksOf, asMe } = await agent();
    const plain = await noteOf([p("본문"), p()], "하나");
    const tagged = await noteOf([p("본문"), p("#여행")], "둘");
    const bold = await noteOf([p(text("#여행", "bold"))], "셋");
    const empty = await asMe.mutation(api.notes.create, { title: "넷" });

    const { notes } = await tool("tag_notes", { notes: [plain, tagged, bold, empty], add: ["#숙소", "여행/제주"] });

    expect(await blocksOf(plain)).toEqual([p("본문"), p("#숙소 #여행/제주"), p()]);
    expect(await blocksOf(tagged)).toEqual([p("본문"), p("#여행 #숙소 #여행/제주")]);
    expect(await blocksOf(bold)).toEqual([p(text("#여행", "bold"), " #숙소 #여행/제주")]);
    expect(await blocksOf(empty)).toEqual([p("#숙소 #여행/제주"), p()]);
    expect(notes[1]).toEqual({
      note: tagged,
      title: "둘",
      was: ["여행"],
      tags: ["여행", "숙소", "여행/제주"],
      version: 3,
      alreadyApplied: false,
    });
    expect((await titlesOf(tool, { tag: "숙소" })).sort()).toEqual(["넷", "둘", "셋", "하나"]);
  });

  it("takes a 태그 off its line whole, and leaves the word of one in a text", async () => {
    const { tool, noteOf, blocksOf } = await agent();
    const lines = await noteOf([p("#여행 #목록 #여행/제주"), p("지난 #여행 이야기"), item(p("#여행")), p("#여행")], "하나");
    const rest = await noteOf([p("#가 #여행 #나 #숙소")], "둘");
    const only = await noteOf([p("#여행 #숙소")], "셋");

    const { notes } = await tool("tag_notes", { notes: [lines, rest, only], remove: ["여행", "숙소"] });

    expect(await blocksOf(lines)).toEqual([p("#목록 #여행/제주"), p("지난 여행 이야기"), item(p("여행"))]);
    expect(await blocksOf(rest)).toEqual([p("#가 #나")]);
    expect(await blocksOf(only)).toEqual([p()]);
    expect(notes.map(({ tags }: { tags: string[] }) => tags)).toEqual([["목록", "여행/제주"], ["가", "나"], []]);
  });

  it("is taken back by undo_note_edit, 노트 by 노트", async () => {
    const { tool, noteOf, blocksOf } = await agent();
    const before = [p("지난 #여행 이야기"), p("#목록")];
    const note = await noteOf(before);

    const { notes } = await tool("tag_notes", { notes: [note], add: ["숙소"], remove: ["여행", "목록"] });
    expect(await blocksOf(note)).toEqual([p("지난 여행 이야기"), p("#숙소")]);
    const [{ version }] = notes;
    await tool("undo_note_edit", { note, version, edit: version });

    expect(await blocksOf(note)).toEqual(before);
    expect(await titlesOf(tool, { tag: "여행" })).toEqual(["내 노트"]);
  });

  it("changes nothing the second time", async () => {
    const { tool, noteOf } = await agent();
    const note = await noteOf([p("본문")]);
    const args = { notes: [note, note], add: ["여행"], remove: ["숙소"] };

    const [first] = (await tool("tag_notes", args)).notes;
    const again = (await tool("tag_notes", args)).notes;

    expect(again).toEqual([{ ...first, was: ["여행"], alreadyApplied: true }]);
    expect((await tool("read_note", { note })).version).toBe(first.version);
  });

  it("changes none when one cannot be", async () => {
    const { tool, noteOf, asMe, blocksOf } = await agent();
    const note = await noteOf([p("본문")]);
    const thrown = await noteOf([p("본문")], "버린 것");
    await asMe.mutation(api.notes.trash, { noteId: thrown });
    const refused = async (args: object, why: RegExp) => await expect(tool("tag_notes", args as never)).rejects.toThrow(why);

    await refused({ notes: [note, thrown], add: ["여행"] }, /notes\[1\] is not found/);
    await refused({ notes: [note], add: ["여행", "두 낱말"] }, /add\[1\] is not a tag/);
    await refused({ notes: [note], add: ["fff"] }, /add\[0\] is not a tag/);
    await refused({ notes: [note], add: ["여행"], remove: ["여행"] }, /both/);
    await refused({ notes: [note] }, /to add or to remove/);
    await refused({ notes: [], add: ["여행"] }, /notes is empty/);
    await refused({ notes: Array(NOTES_AT_ONCE + 1).fill(note), add: ["여행"] }, /more than the 30/);
    expect(await blocksOf(note)).toEqual([p("본문")]);
  });

  it("takes one long 노트 at a time, not several", async () => {
    const { tool, noteOf } = await agent();
    const long = [];
    for (let i = 0; i < 3; i++) long.push(await noteOf([p("x".repeat(900_000))], `긴 ${i}`));

    await expect(tool("tag_notes", { notes: long, add: ["여행"] })).rejects.toThrow(/too long to change at once/);
    expect(await titlesOf(tool, { tag: "여행" })).toEqual([]);
    expect((await tool("tag_notes", { notes: long.slice(0, 1), add: ["여행"] })).notes).toHaveLength(1);
  });
});

describe("rename_tag", () => {
  const settle = (t: Agent["t"]) => t.finishAllScheduledFunctions(vi.runAllTimers);

  it("says how many it would change, changes them when told that number, and is renamed back", async () => {
    const { t, tool, noteOf, blocksOf, asMe } = await agent();
    const trip = await noteOf([p("#여행 가자")], "하나");
    const jeju = await noteOf([p("#여행/제주")], "둘");
    await asMe.mutation(api.notes.trash, { noteId: await noteOf([p("#여행")], "버린 것") });
    const args = { tag: "#여행", to: "휴가" };
    const about = { tag: "여행", to: "휴가", notes: 3, inTrash: 1 };

    expect(await tool("rename_tag", args)).toEqual({ ...about, renamed: false });
    expect(await blocksOf(trip)).toEqual([p("#여행 가자")]);
    await expect(tool("rename_tag", { ...args, notes: 2 })).rejects.toThrow(/3 notes have this tag now, not 2/);
    expect(await blocksOf(trip)).toEqual([p("#여행 가자")]);

    expect(await tool("rename_tag", { ...args, notes: 3 })).toEqual({ ...about, renamed: true });
    await settle(t);
    expect(await blocksOf(trip)).toEqual([p("#휴가 가자")]);
    expect(await blocksOf(jeju)).toEqual([p("#휴가/제주")]);
    expect((await tool("read_note", { note: jeju })).agentChanges).toMatchObject([{ kind: "tag", from: "여행", to: "휴가" }]);
    await expect(tool("rename_tag", { ...args, notes: 3 })).rejects.toThrow(/No note has this tag/);

    await tool("rename_tag", { tag: "휴가", to: "여행", notes: 3 });
    await settle(t);
    expect(await blocksOf(trip)).toEqual([p("#여행 가자")]);
    expect(await blocksOf(jeju)).toEqual([p("#여행/제주")]);
  });

  it("does not make two 태그 one, but puts one under itself and takes it out again", async () => {
    const { t, tool, noteOf, blocksOf } = await agent();
    const trip = await noteOf([p("#여행 #여행/국내")], "하나");
    await noteOf([p("#휴가/제주")], "둘");

    await expect(tool("rename_tag", { tag: "여행", to: "휴가" })).rejects.toThrow(/would become one tag/);
    await expect(tool("rename_tag", { tag: "여행/국내", to: "여행" })).rejects.toThrow(/would become one tag/);

    await tool("rename_tag", { tag: "여행", to: "여행/국내", notes: 1 });
    await settle(t);
    expect(await blocksOf(trip)).toEqual([p("#여행/국내 #여행/국내/국내")]);
    await tool("rename_tag", { tag: "여행/국내", to: "여행", notes: 1 });
    await settle(t);
    expect(await blocksOf(trip)).toEqual([p("#여행 #여행/국내")]);
  });

  it("waits for a rename that is still going, and leaves a big one to the 소유자", async () => {
    const { t, me, tool } = await agent();
    const noteIds = await t.run(async (ctx) => {
      const ids: Id<"notes">[] = [];
      for (let i = 0; i <= RENAME_NOTE_LIMIT; i++) {
        const about = { userId: me, title: `노트 ${i}`, linkedNoteIds: [], isDailyNote: false, updatedAt: 7 };
        const noteId = await ctx.db.insert("notes", { ...about, tags: ["여행"] });
        await ctx.db.insert("noteTags", { userId: me, noteId, tag: "여행" });
        ids.push(noteId);
      }
      return ids;
    });
    await expect(tool("rename_tag", { tag: "여행", to: "휴가" })).rejects.toThrow(/501 notes have it, more than 500/);

    await t.run(async (ctx) => {
      await ctx.db.insert("tagRenames", { userId: me, noteIds: noteIds.slice(0, 1), retags: [{ from: "가", to: "나" }] });
    });
    await expect(tool("rename_tag", { tag: "여행", to: "휴가" })).rejects.toThrow(/still going/);
  });
});

describe("trash_notes", () => {
  it("throws away what the agent or the app brings back whole", async () => {
    const { tool, noteOf, asMe, blocksOf } = await agent();
    const one = await noteOf([p("#여행 하나")], "하나");
    const two = await noteOf([p("둘")], "둘");
    const times = { deletedAt: "2026-12-25T00:00:00.000Z", purgeAt: "2027-01-24T00:00:00.000Z" };

    const { notes } = await tool("trash_notes", { notes: [one, two] });

    expect(notes).toEqual([
      { note: one, title: "하나", inTrash: true, ...times, alreadyApplied: false },
      { note: two, title: "둘", inTrash: true, ...times, alreadyApplied: false },
    ]);
    expect(await asMe.query(api.notes.list, {})).toEqual([]);
    expect((await asMe.query(api.notes.trashed, {})).map(({ title }) => title).sort()).toEqual(["둘", "하나"]);
    vi.advanceTimersByTime(1000);
    expect((await tool("trash_notes", { notes: [one] })).notes).toEqual([{ ...notes[0], alreadyApplied: true }]);

    await asMe.mutation(api.notes.restore, { noteId: two });
    const back = await tool("trash_notes", { notes: [one, two], restore: true });
    expect(back.notes).toEqual([
      { note: one, title: "하나", inTrash: false, alreadyApplied: false },
      { note: two, title: "둘", inTrash: false, alreadyApplied: true },
    ]);
    expect(await blocksOf(one)).toEqual([p("#여행 하나")]);
    expect(await titlesOf(tool, { tag: "여행" })).toEqual(["하나"]);
    expect((await tool("read_note", { note: one })).agentChanges).toMatchObject([{ kind: "restored" }, { kind: "trashed" }]);
  });

  it("moves none when one is not there", async () => {
    const { tool, noteOf } = await agent();
    const note = await noteOf([p("하나")]);

    await expect(tool("trash_notes", { notes: [note, "없는 id"] })).rejects.toThrow(/notes\[1\] is not found/);
    expect((await tool("find_notes", { inTrash: true })).notes).toEqual([]);
  });

  it("keeps the record of it as long as a replaced body, and none of a 노트 gone for good", async () => {
    const { t, tool, noteOf } = await agent();
    const note = await noteOf([p("하나")]);
    const gone = await noteOf([p("둘")], "둘");
    await tool("trash_notes", { notes: [note, gone] });
    await tool("trash_notes", { notes: [note], restore: true });
    const kept = () => t.run(async (ctx) => (await ctx.db.query("agentNoteChanges").collect()).map((row) => row.noteId));

    vi.advanceTimersByTime(TRASH_RETENTION_MS - 1000);
    await tool("rename_note", { note, title: "새 이름" });
    await t.mutation(internal.crons.purgeAgentNoteChanges, {});
    expect(await kept()).toHaveLength(4);

    vi.advanceTimersByTime(2000);
    await t.mutation(internal.crons.purgeTrashedNotes, {});
    expect(await kept()).toEqual([note, note, note]);

    vi.advanceTimersByTime(AGENT_EDIT_RETENTION_MS - TRASH_RETENTION_MS + 1000);
    await t.mutation(internal.crons.purgeAgentNoteChanges, {});
    expect(await kept()).toEqual([note]);
  });
});

describe("find_notes by more than words", () => {
  /** Edited at midnight in Seoul of the 20th and of the two days after. */
  async function threeDays() {
    const setup = await agent();
    const made: Id<"notes">[] = [];
    for (const [i, title] of ["스무날", "스무하루", "스무이틀"].entries()) {
      vi.setSystemTime(new Date(`2026-12-${20 + i}T00:00:00+09:00`));
      made.push(await setup.noteOf([p(i === 1 ? "회의 준비" : "#여행 회의")], title));
    }
    return { ...setup, made };
  }

  it("by when it was edited, alone or with a 태그 or words", async () => {
    const { tool } = await threeDays();
    const updatedAfter = "2026-12-21T00:00:00+09:00";

    expect(await titlesOf(tool, { updatedAfter })).toEqual(["스무이틀", "스무하루"]);
    expect(await titlesOf(tool, { updatedBefore: "2026-12-22T00:00+09:00" })).toEqual(["스무하루", "스무날"]);
    expect(await titlesOf(tool, { updatedAfter, updatedBefore: "2026-12-21T15:00:00Z" })).toEqual(["스무하루"]);
    expect(await titlesOf(tool, { updatedAfter, tag: "여행" })).toEqual(["스무이틀"]);
    expect(await titlesOf(tool, { updatedAfter, query: "준비" })).toEqual(["스무하루"]);
    await expect(tool("find_notes", { updatedAfter: "2026-12-21" })).rejects.toThrow(
      /updatedAfter must be a time with its zone/,
    );
  });

  it("by the date of a 데일리 노트, latest first", async () => {
    const { tool, asMe, save } = await threeDays();
    for (const [i, date] of ["2026-12-01", "2026-12-03", "2026-12-02"].entries()) {
      const noteId = await asMe.mutation(api.dailyNotes.open, { date });
      if (i === 0) await save(noteId, 1, [p("#여행")]);
    }

    expect(await titlesOf(tool, { dailyFrom: "2026-12-02" })).toEqual(["2026-12-03", "2026-12-02"]);
    expect(await titlesOf(tool, { dailyFrom: "2026-12-01", dailyTo: "2026-12-02" })).toEqual(["2026-12-02", "2026-12-01"]);
    expect(await titlesOf(tool, { dailyTo: "2026-12-31", tag: "여행" })).toEqual(["2026-12-01"]);
    await expect(tool("find_notes", { dailyTo: "2026-02-30" })).rejects.toThrow(/dailyTo must be a date/);
  });

  it("by the 노트 it links to, with the text around the link", async () => {
    const { tool, noteOf, asMe, made } = await threeDays();
    const [target, , tagged] = made;
    const from = await noteOf([p("지난 ", link(target, "옛 이름"), " 참고")], "가리킴");
    const self = await asMe.mutation(api.notes.create, { title: "버린 것" });
    await noteOf([p(link(target, "스무날"), " #여행")], "태그도 있음");
    await asMe.mutation(api.notes.trash, { noteId: self });

    const { notes } = await tool("find_notes", { linksTo: target });
    expect(notes.map(({ title }: { title: string }) => title).sort()).toEqual(["가리킴", "태그도 있음"]);
    expect(notes.find(({ note }: { note: string }) => note === from).excerpt).toBe("지난 [[스무날]] 참고");
    expect(await titlesOf(tool, { linksTo: target, tag: "여행" })).toEqual(["태그도 있음"]);
    expect(await titlesOf(tool, { linksTo: tagged })).toEqual([]);
  });

  it("in the 휴지통 only when asked, by words of the title", async () => {
    const { tool, made } = await threeDays();
    await tool("trash_notes", { notes: [made[0]] });
    vi.advanceTimersByTime(1000);
    await tool("trash_notes", { notes: [made[1]] });

    expect(await titlesOf(tool, { inTrash: true })).toEqual(["스무하루", "스무날"]);
    expect(await titlesOf(tool, { inTrash: true, query: "날" })).toEqual(["스무날"]);
    expect(await titlesOf(tool, { inTrash: true, tag: "여행" })).toEqual(["스무날"]);
    expect(await titlesOf(tool, { tag: "여행" })).toEqual(["스무이틀"]);
    expect((await tool("find_notes", { inTrash: true })).notes[0]).toMatchObject({ purgeAt: expect.any(String) });
    expect(await tool("find_notes", { tag: "여행" })).toEqual({
      notes: [
        {
          note: made[2],
          title: "스무이틀",
          folder: null,
          dailyNoteDate: null,
          tags: ["여행"],
          updatedAt: "2026-12-21T15:00:00.000Z",
          excerpt: null,
        },
      ],
    });
  });
});
