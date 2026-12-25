/// <reference types="vite/client" />
/** 템플릿 (zk-note#140, ADR-0046): kept apart from 노트, and what a new 데일리 노트 starts from. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api.js";
import type { Doc, Id } from "./_generated/dataModel.js";
import { identityOf, twoOwners } from "./fixtures.test.ts";
import { TEMPLATE_CHECKBOX_LIMIT, TEMPLATE_LIMIT, TEMPLATE_MAX_BYTES } from "./limits.ts";
import { type DocNode, EMPTY_DOC, parseDetail, parseDoc } from "./noteDoc.ts";

const FRIDAY = "2026-12-25";
const line = (text?: string): DocNode => ({ type: "paragraph", ...(text && { content: [{ type: "text", text }] }) });
const box = (title: string, ...under: DocNode[]): DocNode => ({
  type: "taskItem",
  attrs: { checked: false, taskId: null },
  content: [line(title), ...under],
});
const boxes = (...content: DocNode[]): DocNode => ({ type: "taskList", content });
const docOf = (...content: DocNode[]) => JSON.stringify({ type: "doc", content });

type Me = Awaited<ReturnType<typeof twoOwners>>["asMe"];

async function makeTemplate(asMe: Me, doc: string, { forDaily = true } = {}): Promise<Id<"noteTemplates">> {
  const templateId = await asMe.mutation(api.noteTemplates.create, { name: "하루" });
  await asMe.mutation(api.noteTemplates.save, { templateId, doc });
  if (forDaily) {
    await asMe.mutation(api.noteTemplates.setForDaily, { templateId });
  }
  return templateId;
}

const openDay = (asMe: Me, date = FRIDAY) =>
  asMe.mutation(api.dailyNotes.open, { date, leaveInTrash: true, withTemplate: true });
const bodyOf = async (asMe: Me, noteId: Id<"notes">) => {
  const { doc, version } = await asMe.query(api.notes.getBody, { noteId });
  return { doc: parseDoc(doc), version };
};
const titles = (tasks: Doc<"tasks">[]) => tasks.map(({ title }) => title).sort();

afterEach(() => void vi.useRealTimers());

describe("템플릿", () => {
  it("is made, renamed, written and deleted", async () => {
    const { asMe } = await twoOwners();
    const templateId = await asMe.mutation(api.noteTemplates.create, { name: " 회의록 " });
    expect(await asMe.query(api.noteTemplates.list, {})).toMatchObject([{ _id: templateId, name: "회의록", doc: EMPTY_DOC }]);

    await asMe.mutation(api.noteTemplates.rename, { templateId, name: "주간 회의" });
    await asMe.mutation(api.noteTemplates.save, { templateId, doc: docOf(line("안건")) });
    expect(await asMe.query(api.noteTemplates.list, {})).toMatchObject([{ name: "주간 회의", doc: docOf(line("안건")) }]);

    await asMe.mutation(api.noteTemplates.remove, { templateId });
    expect(await asMe.query(api.noteTemplates.list, {})).toEqual([]);
  });

  it("is in no list of 노트 or 태스크, whatever it holds", async () => {
    const { asMe } = await twoOwners();
    await makeTemplate(asMe, docOf(line("안건"), boxes(box("물 마시기"))));

    expect(await asMe.query(api.tasks.list, {})).toEqual([]);
    expect(await asMe.query(api.notes.list, {})).toEqual([]);
    expect(await asMe.query(api.notes.search, { query: "안건" })).toEqual([]);
  });

  it("points at no 태스크 and holds no 첨부, whatever is saved", async () => {
    const { asMe } = await twoOwners();
    const taskId = await asMe.mutation(api.tasks.create, { title: "진짜 태스크" });
    const attachment: DocNode = { type: "attachment", attrs: { attachmentId: "x" } };
    const copied = { ...box("복사한 것"), attrs: { checked: true, taskId } };
    await makeTemplate(asMe, docOf(boxes(copied), attachment, { type: "blockquote", content: [attachment] }));

    const [{ doc }] = await asMe.query(api.noteTemplates.list, {});
    expect(parseDoc(doc).content).toEqual([
      boxes({ ...copied, attrs: { checked: true, taskId: null } }),
      { type: "blockquote", content: [line()] },
    ]);
  });

  it("is refused without a name, too large, with too many checkboxes, or past the number kept", async () => {
    const { asMe } = await twoOwners();
    const templateId = await makeTemplate(asMe, docOf(line("처음")));
    const save = (doc: string) => asMe.mutation(api.noteTemplates.save, { templateId, doc });

    await expect(asMe.mutation(api.noteTemplates.create, { name: " " })).rejects.toThrow(/name/u);
    await expect(save(docOf(line("가".repeat(TEMPLATE_MAX_BYTES / 3))))).rejects.toThrow(/tooLarge/u);
    const many = Array.from({ length: TEMPLATE_CHECKBOX_LIMIT + 1 }, () => box("하나"));
    await expect(save(docOf(boxes(...many)))).rejects.toThrow(/tooManyCheckboxes/u);
    expect(await asMe.query(api.noteTemplates.list, {})).toMatchObject([{ doc: docOf(line("처음")) }]);

    for (let i = 1; i < TEMPLATE_LIMIT; i++) {
      await asMe.mutation(api.noteTemplates.create, { name: `${i}` });
    }
    await expect(asMe.mutation(api.noteTemplates.create, { name: "하나 더" })).rejects.toThrow(/At most/u);
  });

  it("is only its 소유자's", async () => {
    const { t, asMe, them } = await twoOwners();
    const templateId = await makeTemplate(asMe, docOf(line("내 것")));
    const asThem = t.withIdentity(identityOf(them));

    expect(await asThem.query(api.noteTemplates.list, {})).toEqual([]);
    for (const attempt of [
      asThem.mutation(api.noteTemplates.save, { templateId, doc: EMPTY_DOC }),
      asThem.mutation(api.noteTemplates.rename, { templateId, name: "남의 것" }),
      asThem.mutation(api.noteTemplates.remove, { templateId }),
      asThem.mutation(api.noteTemplates.setForDaily, { templateId }),
    ]) {
      await expect(attempt).rejects.toThrow(/not owned/iu);
    }
    expect((await bodyOf(asThem, await openDay(asThem))).doc).toEqual(parseDoc(EMPTY_DOC));
  });
});

describe("a new 데일리 노트", () => {
  it("starts from the 템플릿 for it, with that day's date and weekday", async () => {
    const { asMe } = await twoOwners();
    await makeTemplate(asMe, docOf(line("{{날짜}} {{요일}}"), line("오늘 할 일")));

    expect(await bodyOf(asMe, await openDay(asMe))).toEqual({
      doc: parseDoc(docOf(line("2026-12-25 금요일"), line("오늘 할 일"))),
      version: 2,
    });
    expect((await bodyOf(asMe, await openDay(asMe, "2028-02-29"))).doc.content?.[0]).toEqual(line("2028-02-29 화요일"));
  });

  it("starts empty once no 템플릿 is for it, and from the last one chosen", async () => {
    const { asMe } = await twoOwners();
    const first = await makeTemplate(asMe, docOf(line("첫째")));
    await makeTemplate(asMe, docOf(line("둘째")));
    expect((await bodyOf(asMe, await openDay(asMe, "2026-12-01"))).doc).toEqual(parseDoc(docOf(line("둘째"))));

    await asMe.mutation(api.noteTemplates.setForDaily, { templateId: null });
    expect((await bodyOf(asMe, await openDay(asMe, "2026-12-02"))).doc).toEqual(parseDoc(EMPTY_DOC));

    await asMe.mutation(api.noteTemplates.setForDaily, { templateId: first });
    await asMe.mutation(api.noteTemplates.remove, { templateId: first });
    expect((await bodyOf(asMe, await openDay(asMe, "2026-12-03"))).doc).toEqual(parseDoc(EMPTY_DOC));
  });

  it("starts empty for an app that does not ask for the 템플릿", async () => {
    const { asMe } = await twoOwners();
    await makeTemplate(asMe, docOf(line("오늘 할 일")));

    const noteId = await asMe.mutation(api.dailyNotes.open, { date: FRIDAY });

    expect(await bodyOf(asMe, noteId)).toEqual({ doc: parseDoc(EMPTY_DOC), version: 1 });
  });

  it("has a 태스크 of its own for each checkbox, those under one its 하위 태스크", async () => {
    const { asMe } = await twoOwners();
    const link: DocNode = { type: "wikiLink", attrs: { noteId: null, target: "계획" } };
    const linked = box("보기 ", line("메모"), boxes(box("하위")), line());
    linked.content![0].content!.push(link);
    await makeTemplate(asMe, docOf(boxes(box("물 마시기"), linked, box(""))));

    const days = [await openDay(asMe, "2026-12-24"), await openDay(asMe, FRIDAY)];

    const tasks = await asMe.query(api.tasks.list, {});
    expect(titles(tasks)).toEqual(["물 마시기", "물 마시기", "보기 [[계획]]", "보기 [[계획]]", "하위", "하위"]);
    const ids = new Set<unknown>();
    for (const [i, noteId] of days.entries()) {
      const mine = tasks.filter((task) => task.linkedNoteId === noteId);
      const named = (title: string) => mine.find((task) => task.title === title)!;
      expect(mine.map(({ linkedDate }) => linkedDate)).toEqual(new Array(3).fill(["2026-12-24", FRIDAY][i]));
      const ref = (title: string) => ({ type: "taskItem", attrs: { taskId: named(title)._id }, content: [line()] });
      const { doc } = await bodyOf(asMe, noteId);
      expect(doc.content).toEqual([boxes(ref("물 마시기"), ref("보기 [[계획]]"), box(""))]);
      expect(named("하위").parentId).toBe(named("보기 [[계획]]")._id);
      expect(parseDetail(named("보기 [[계획]]").detail!).content).toEqual([
        { ...line("메모"), knowsTones: true },
        boxes(ref("하위")),
      ]);
      expect(await asMe.query(api.tasks.references, { taskId: named("물 마시기")._id })).toBe(1);
      for (const { _id } of mine) {
        ids.add(_id);
      }
    }
    expect(ids.size).toBe(6);
  });

  // Convex runs one of two at once after the other, as here. `e2e/templates.spec.ts` has two devices.
  it("has it once when the day is opened twice", async () => {
    const { asMe } = await twoOwners();
    await makeTemplate(asMe, docOf(line("오늘"), boxes(box("물 마시기"))));

    const [here, there] = await Promise.all([openDay(asMe), openDay(asMe)]);

    expect(there).toBe(here);
    expect(titles(await asMe.query(api.tasks.list, {}))).toEqual(["물 마시기"]);
    const { doc, version } = await bodyOf(asMe, here);
    expect(doc.content).toHaveLength(2);
    expect(version).toBe(2);
  });

  it("keeps what is in it, in the 휴지통 or not, when opened again", async () => {
    const { asMe } = await twoOwners();
    const noteId = await asMe.mutation(api.dailyNotes.open, { date: FRIDAY });
    const doc = docOf(line("내가 쓴 글"));
    await asMe.mutation(api.notes.saveBody, { noteId, baseVersion: 1, doc, saveKey: "k" });
    await makeTemplate(asMe, docOf(line("템플릿")));

    expect(await openDay(asMe)).toBe(noteId);
    await asMe.mutation(api.notes.trash, { noteId });
    expect(await openDay(asMe)).toBe(noteId);

    expect((await bodyOf(asMe, noteId)).doc).toEqual(parseDoc(doc));
  });

  it("stays empty when it was there and empty", async () => {
    const { asMe } = await twoOwners();
    const noteId = await asMe.mutation(api.dailyNotes.open, { date: FRIDAY });
    await makeTemplate(asMe, docOf(line("템플릿")));

    expect(await openDay(asMe)).toBe(noteId);

    expect(await bodyOf(asMe, noteId)).toEqual({ doc: parseDoc(EMPTY_DOC), version: 1 });
  });

  describe("written in on a device that had it blank", () => {
    const written = docOf(line("밖에서 쓴 글"));
    const start = async () => {
      const { asMe } = await twoOwners();
      await makeTemplate(asMe, docOf(line("오늘"), boxes(box("물 마시기", boxes(box("한 잔"))), box("산책"))));
      const noteId = await openDay(asMe);
      const save = (baseVersion: number, doc = written) =>
        asMe.mutation(api.notes.applyBody, { key: `k${baseVersion}`, noteId, title: FRIDAY, baseVersion, doc, saveKey: "k" });
      return { asMe, noteId, save };
    };

    it("keeps that, and not the 템플릿 another device started it from", async () => {
      const { asMe, noteId, save } = await start();

      expect(await save(1)).toEqual({ status: "saved", version: 3 });

      expect(await bodyOf(asMe, noteId)).toEqual({ doc: parseDoc(written), version: 3 });
      expect(await asMe.query(api.tasks.list, {})).toEqual([]);
      expect(await asMe.query(api.notes.list, {})).toHaveLength(1);
    });

    it.each([
      ["in the very millisecond they were made", 0],
      ["later", 1000],
    ])("keeps the 태스크 of the 템플릿 that was touched meanwhile, %s", async (_, ms) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      const { asMe, save } = await start();
      vi.setSystemTime(Date.now() + ms);
      const walk = (await asMe.query(api.tasks.list, {})).find(({ title }) => title === "산책")!;
      await asMe.mutation(api.tasks.update, { taskId: walk._id, title: "긴 산책" });

      await save(1);

      expect(titles(await asMe.query(api.tasks.list, {}))).toEqual(["긴 산책"]);
    });

    it("keeps the 템플릿 once someone has written in it, and what was written blank goes into a 충돌 사본", async () => {
      const { asMe, noteId, save } = await start();
      const theirs = docOf(line("오늘"), line("다른 기기에서 쓴 글"));
      await save(2, theirs);

      expect(await save(1)).toMatchObject({ status: "copied" });

      expect((await bodyOf(asMe, noteId)).doc).toEqual(parseDoc(theirs));
    });
  });

  it("can start from the fullest 템플릿 there can be", async () => {
    const { asMe } = await twoOwners();
    const all = Array.from({ length: TEMPLATE_CHECKBOX_LIMIT }, (_, i) => box(`${i}`));
    await makeTemplate(asMe, docOf(boxes(...all)));

    await openDay(asMe);

    expect(await asMe.query(api.tasks.list, {})).toHaveLength(TEMPLATE_CHECKBOX_LIMIT);
  });
});
