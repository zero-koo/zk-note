/// <reference types="vite/client" />
/**
 * 노트 bodies (ADR-0014): one ProseMirror JSON document per 노트, saved only
 * when the save names the current version, with search text and links
 * derived on the server.
 */
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";
import { identityOf, seedNote, seedTask, twoOwners } from "./fixtures.test.ts";
import { BODY_MAX_BYTES, type DocNode, withPlainChecks } from "./noteDoc.ts";

const text = (t: string, bold = false): DocNode =>
  bold ? ({ type: "text", text: t, marks: [{ type: "bold" }] } as DocNode) : { type: "text", text: t };
const paragraph = (...content: DocNode[]): DocNode => ({ type: "paragraph", content });
const link = (target: string, noteId: string | null): DocNode => ({
  type: "wikiLink",
  attrs: { target, noteId },
});
const doc = (...content: DocNode[]) => JSON.stringify({ type: "doc", content });

/** A bullet list `depth` levels deep, bold text at every level. */
function nestedList(depth: number): DocNode {
  const item: DocNode = { type: "listItem", content: [paragraph(text(`${depth}단`, true))] };
  if (depth > 1) {
    item.content!.push(nestedList(depth - 1));
  }
  return { type: "bulletList", content: [item] };
}

async function myNote(asMe: Awaited<ReturnType<typeof twoOwners>>["asMe"], title = "내 노트") {
  return (await asMe.mutation(api.notes.create, { title })) as Id<"notes">;
}

describe("notes.saveBody", () => {
  it("starts a new 노트 with an empty body at version 1", async () => {
    const { asMe } = await twoOwners();
    const noteId = await myNote(asMe);

    const body = await asMe.query(api.notes.getBody, { noteId });

    expect(body).toMatchObject({ version: 1 });
  });

  it("saves the document as a string and raises the version", async () => {
    const { t, asMe } = await twoOwners();
    const noteId = await myNote(asMe);
    const deep = doc(nestedList(4));

    const result = await asMe.mutation(api.notes.saveBody, { saveKey: "k", noteId, baseVersion: 1, doc: deep });

    expect(result).toEqual({ status: "saved", version: 2 });
    expect(await asMe.query(api.notes.getBody, { noteId })).toEqual({
      doc: deep,
      version: 2,
    });
    const stored = await t.run(async (ctx) => await ctx.db.query("noteBodies").first());
    expect(typeof stored?.doc).toBe("string");
  });

  it("keeps the first save in the 노트 when a second one comes from a stale version", async () => {
    const { asMe } = await twoOwners();
    const noteId = await myNote(asMe);
    await asMe.mutation(api.notes.saveBody, { saveKey: "a", noteId, baseVersion: 1, doc: doc(paragraph(text("먼저"))) });

    const result = await asMe.mutation(api.notes.saveBody, {
      saveKey: "b",
      noteId,
      baseVersion: 1,
      doc: doc(paragraph(text("나중"))),
    });

    expect(result).toMatchObject({ status: "conflict", version: 2 });
    const body = await asMe.query(api.notes.getBody, { noteId });
    expect(body).toMatchObject({ version: 2, doc: doc(paragraph(text("먼저"))) });
  });

  it("refuses a body that is not a document", async () => {
    const { asMe } = await twoOwners();
    const noteId = await myNote(asMe);

    await expect(
      asMe.mutation(api.notes.saveBody, { saveKey: "k", noteId, baseVersion: 1, doc: "# 마크다운" }),
    ).rejects.toThrow(/not JSON/u);
    await expect(asMe.mutation(api.notes.saveBody, { saveKey: "k", noteId, baseVersion: 1, doc: "[]" })).rejects.toThrow(
      /not a document/u,
    );
  });

  it("refuses a body past the size limit", async () => {
    const { asMe } = await twoOwners();
    const noteId = await myNote(asMe);
    const big = doc(paragraph(text("가".repeat(BODY_MAX_BYTES / 3))));

    await expect(asMe.mutation(api.notes.saveBody, { saveKey: "k", noteId, baseVersion: 1, doc: big })).rejects.toThrow(
      /too large/u,
    );
  });

  it("saves a body of nearly all text up to the limit, still found by its opening words", async () => {
    const { asMe } = await twoOwners();
    const noteId = await myNote(asMe);
    const nearLimit = doc(paragraph(text(`첫머리 ${"가".repeat(BODY_MAX_BYTES / 3 - 100)}`)));

    const result = await asMe.mutation(api.notes.saveBody, { saveKey: "k", noteId, baseVersion: 1, doc: nearLimit });

    expect(result).toEqual({ status: "saved", version: 2 });
    const hits = await asMe.query(api.notes.search, { query: "첫머리" });
    expect(hits.map((n) => n._id)).toEqual([noteId]);
  });

  it("keeps only the 소유자's existing 노트 in linkedNoteIds", async () => {
    const { t, asMe, them } = await twoOwners();
    const noteId = await myNote(asMe);
    const target = await myNote(asMe, "대상");
    const gone = await myNote(asMe, "지울 것");
    await asMe.mutation(api.notes.remove, { noteId: gone });
    const theirs = await seedNote(t, them);

    await asMe.mutation(api.notes.saveBody, {
      saveKey: "k",
      noteId,
      baseVersion: 1,
      doc: doc(
        paragraph(
          link("대상", target),
          link("대상", target),
          link("지울 것", gone),
          link("남의 노트", theirs),
          link("엉터리", "not-an-id"),
          link("이름만", null),
        ),
      ),
    });

    const note = await asMe.query(api.notes.get, { noteId });
    expect(note.linkedNoteIds).toEqual([target]);
  });

  it("refuses to read another 소유자's body", async () => {
    const { t, asMe, them } = await twoOwners();
    const theirs = await seedNote(t, them);

    await expect(asMe.query(api.notes.getBody, { noteId: theirs })).rejects.toThrow(/not found or not owned/iu);
  });

  it("refuses to save another 소유자's 노트", async () => {
    const { t, asMe, them } = await twoOwners();
    const theirs = await seedNote(t, them);

    await expect(
      asMe.mutation(api.notes.saveBody, { saveKey: "k", noteId: theirs, baseVersion: 1, doc: doc() }),
    ).rejects.toThrow(/not found or not owned/iu);
  });

  it("deletes the body with its 노트", async () => {
    const { t, asMe } = await twoOwners();
    const noteId = await myNote(asMe);

    await asMe.mutation(api.notes.remove, { noteId });

    expect(await t.run(async (ctx) => await ctx.db.query("noteBodies").collect())).toEqual([]);
  });
});

describe("notes.search", () => {
  it("finds a 노트 by its body text and by a link's name, only the 소유자's", async () => {
    const { t, asMe, them } = await twoOwners();
    const noteId = await myNote(asMe);
    await seedNote(t, them, { text: "비밀" });
    await asMe.mutation(api.notes.saveBody, {
      saveKey: "k",
      noteId,
      baseVersion: 1,
      doc: doc(paragraph(text("비밀 계획은"), link("회의록", null), text("참고"))),
    });

    const byText = await asMe.query(api.notes.search, { query: "비밀" });
    const byLink = await asMe.query(api.notes.search, { query: "회의록" });

    expect(byText.map((n) => n.title)).toEqual(["내 노트"]);
    expect(byLink.map((n) => n.title)).toEqual(["내 노트"]);
  });

  it("filters by tag when one is given, and treats an empty tag as none", async () => {
    const { asMe } = await twoOwners();
    const bodies = { "태그 있는 노트": "비밀 #일기", "태그 없는 노트": "비밀" };
    for (const [title, body] of Object.entries(bodies)) {
      const noteId = await myNote(asMe, title);
      await asMe.mutation(api.notes.saveBody, { saveKey: "k", noteId, baseVersion: 1, doc: doc(paragraph(text(body))) });
    }

    const filtered = await asMe.query(api.notes.search, { query: "비밀", tag: "일기" });
    const all = await asMe.query(api.notes.search, { query: "비밀", tag: "" });

    expect(filtered.map((n) => n.title)).toEqual(["태그 있는 노트"]);
    expect(all.map((n) => n.title).sort()).toEqual(["태그 없는 노트", "태그 있는 노트"]);
  });
});

describe("노트 bodies stay out of lists", () => {
  it("lists 노트 and the 폴더 tree without any body in them", async () => {
    const { asMe } = await twoOwners();
    const noteId = await myNote(asMe);
    await asMe.mutation(api.notes.saveBody, { saveKey: "k", noteId, baseVersion: 1, doc: doc(paragraph(text("본문 글자"))) });

    const listed = JSON.stringify([await asMe.query(api.notes.list, {}), await asMe.query(api.tree.get, {})]);

    expect(listed).not.toContain("본문 글자");
  });
});

describe("충돌 사본 (ADR-0014)", () => {
  /** A 노트 saved once from version 1, so that another save from 1 is stale. */
  async function savedElsewhere(asMe: Awaited<ReturnType<typeof twoOwners>>["asMe"], noteId: Id<"notes">) {
    await asMe.mutation(api.notes.saveBody, {
      saveKey: "other-device",
      noteId,
      baseVersion: 1,
      doc: doc(paragraph(text("다른 기기"))),
    });
  }

  async function lateSave(
    asMe: Awaited<ReturnType<typeof twoOwners>>["asMe"],
    noteId: Id<"notes">,
    late: string,
    saveKey = "this-device",
  ) {
    const result = await asMe.mutation(api.notes.saveBody, { saveKey, noteId, baseVersion: 1, doc: late });
    if (result.status !== "conflict") {
      throw new Error("expected a conflict");
    }
    return result.copyId;
  }

  it("keeps the refused document in a new 노트 in the same 폴더, marked in its title", async () => {
    const { asMe } = await twoOwners();
    const folderId = (await asMe.mutation(api.folders.create, { name: "회사" })) as Id<"folders">;
    const noteId = (await asMe.mutation(api.notes.create, {
      title: "회의",
      folderId,
    })) as Id<"notes">;
    await savedElsewhere(asMe, noteId);
    const late = doc(paragraph(text("이 기기의 편집 #업무")));

    const copyId = await lateSave(asMe, noteId, late);

    expect(copyId).not.toBe(noteId);
    expect(await asMe.query(api.notes.get, { noteId: copyId })).toMatchObject({
      title: "회의 (충돌 사본)",
      folderId,
      tags: ["업무"],
      isDailyNote: false,
    });
    expect(await asMe.query(api.notes.getBody, { noteId: copyId })).toMatchObject({ doc: late });
    expect(await asMe.query(api.notes.getBody, { noteId })).toMatchObject({
      doc: doc(paragraph(text("다른 기기"))),
    });
    const hits = await asMe.query(api.notes.search, { query: "편집" });
    expect(hits.map((n) => n._id)).toEqual([copyId]);
  });

  it("makes one 사본 however often the same save is retried, holding the latest document", async () => {
    const { t, asMe } = await twoOwners();
    const noteId = await myNote(asMe, "회의");
    await savedElsewhere(asMe, noteId);

    const first = await lateSave(asMe, noteId, doc(paragraph(text("첫 시도"))));
    const retried = await lateSave(asMe, noteId, doc(paragraph(text("첫 시도"))));
    const more = await lateSave(asMe, noteId, doc(paragraph(text("첫 시도 뒤에 더 쓴 것"))));

    expect(new Set([first, retried, more])).toEqual(new Set([first]));
    const notes = await t.run(async (ctx) => await ctx.db.query("notes").collect());
    expect(notes.map((n) => n.title).sort()).toEqual(["회의", "회의 (충돌 사본)"]);
    expect(await asMe.query(api.notes.getBody, { noteId: first })).toMatchObject({
      doc: doc(paragraph(text("첫 시도 뒤에 더 쓴 것"))),
    });
  });

  it("answers a save replayed after it landed as saved, making no 사본", async () => {
    const { t, asMe } = await twoOwners();
    const noteId = await myNote(asMe);
    const save = { saveKey: "this-device", noteId, baseVersion: 1, doc: doc(paragraph(text("한 번"))) };
    await asMe.mutation(api.notes.saveBody, save);

    const replayed = await asMe.mutation(api.notes.saveBody, save);

    expect(replayed).toEqual({ status: "saved", version: 2 });
    const notes = await t.run(async (ctx) => await ctx.db.query("notes").collect());
    expect(notes).toHaveLength(1);
  });

  it("does not write over a 사본 edited since, and keeps the late save in another", async () => {
    const { asMe } = await twoOwners();
    const noteId = await myNote(asMe, "회의");
    await savedElsewhere(asMe, noteId);
    const copyId = await lateSave(asMe, noteId, doc(paragraph(text("첫 시도"))));
    await asMe.mutation(api.notes.saveBody, {
      saveKey: "copy-editor",
      noteId: copyId,
      baseVersion: 1,
      doc: doc(paragraph(text("사본에서 고친 것"))),
    });

    const again = await lateSave(asMe, noteId, doc(paragraph(text("첫 시도에 더 쓴 것"))));

    expect(again).not.toBe(copyId);
    expect(await asMe.query(api.notes.getBody, { noteId: copyId })).toMatchObject({
      doc: doc(paragraph(text("사본에서 고친 것"))),
    });
    expect(await asMe.query(api.notes.getBody, { noteId: again })).toMatchObject({
      doc: doc(paragraph(text("첫 시도에 더 쓴 것"))),
    });
  });

  it("makes a 사본 of its own for each refused run of edits", async () => {
    const { asMe } = await twoOwners();
    const noteId = await myNote(asMe);
    await savedElsewhere(asMe, noteId);

    const one = await lateSave(asMe, noteId, doc(paragraph(text("탭 하나"))), "tab-1");
    const two = await lateSave(asMe, noteId, doc(paragraph(text("탭 둘"))), "tab-2");

    expect(one).not.toBe(two);
  });

  it("shows a 태스크 checkbox in the 사본 as the same 태스크, making no new one", async () => {
    const { t, me, asMe } = await twoOwners();
    const taskId = await seedTask(t, me, "장보기");
    const noteId = await myNote(asMe);
    await savedElsewhere(asMe, noteId);
    const late = doc({
      type: "taskList",
      content: [
        {
          type: "taskItem",
          attrs: { checked: false, taskId },
          content: [paragraph(text("장보기"))],
        },
      ],
    });

    const copyId = await lateSave(asMe, noteId, late);

    const body = await asMe.query(api.notes.getBody, { noteId: copyId });
    expect(body.doc).toContain(`"taskId":"${taskId}"`);
    const tasks = await t.run(async (ctx) => await ctx.db.query("tasks").collect());
    expect(tasks.map((task) => task._id)).toEqual([taskId]);
  });

  it("makes a plain 노트 of a 데일리 노트's 사본, leaving the date to the 데일리 노트", async () => {
    const { asMe } = await twoOwners();
    const noteId = await asMe.mutation(api.dailyNotes.open, { date: "2026-12-14" });
    await savedElsewhere(asMe, noteId);

    const copyId = await lateSave(asMe, noteId, doc(paragraph(text("늦은 일기"))));

    expect(await asMe.query(api.notes.get, { noteId: copyId })).toMatchObject({
      title: "2026-12-14 (충돌 사본)",
      isDailyNote: false,
    });
    expect(await asMe.mutation(api.dailyNotes.open, { date: "2026-12-14" })).toBe(noteId);
  });

  it("does not make a 사본 from a body it would refuse anyway", async () => {
    const { t, asMe } = await twoOwners();
    const noteId = await myNote(asMe);
    await savedElsewhere(asMe, noteId);

    await expect(lateSave(asMe, noteId, "[]")).rejects.toThrow(/not a document/u);

    const notes = await t.run(async (ctx) => await ctx.db.query("notes").collect());
    expect(notes).toHaveLength(1);
  });

  it("does not reach another 소유자's 사본 through its key", async () => {
    const { t, them, asMe } = await twoOwners();
    const asThem = t.withIdentity(identityOf(them));
    const mine = await myNote(asMe);
    const theirs = (await asThem.mutation(api.notes.create, { title: "남의 노트" })) as Id<"notes">;
    await savedElsewhere(asMe, mine);
    await savedElsewhere(asThem, theirs);
    const theirCopy = await lateSave(asThem, theirs, doc(paragraph(text("남의 사본"))), "same-key");

    const myCopy = await lateSave(asMe, mine, doc(paragraph(text("내 사본"))), "same-key");

    expect(myCopy).not.toBe(theirCopy);
    expect(await asThem.query(api.notes.getBody, { noteId: theirCopy })).toMatchObject({
      doc: doc(paragraph(text("남의 사본"))),
    });
  });
});

describe("colors saved by an app from before them (ADR-0034)", () => {
  const red = (value: string): DocNode => ({ ...text(value), color: "red" });
  /** As that app writes text: what stood apart by color alone is one piece. */
  const plain = text;
  const known = (...blocks: DocNode[]): DocNode[] =>
    blocks.map((block, i) => (i === 0 ? { ...block, knowsTones: true } : block));

  async function saved(before: DocNode[], after: DocNode[]) {
    const { asMe } = await twoOwners();
    const noteId = await myNote(asMe);
    await asMe.mutation(api.notes.saveBody, { saveKey: "new", noteId, baseVersion: 1, doc: doc(...known(...before)) });
    const save = { key: "1", title: "내 노트", saveKey: "old", noteId, baseVersion: 2, doc: doc(...after) };
    await asMe.mutation(api.notes.applyBody, save);
    return JSON.parse((await asMe.query(api.notes.getBody, { noteId })).doc).content;
  }

  it("come back on the lines that app left alone, whatever else it did to them", async () => {
    const before = [paragraph(text("앞 "), red("빨강"), text(" 뒤")), paragraph(red("지울 줄")), paragraph(red("고칠 줄"))];
    const after = [paragraph(plain("새 줄")), paragraph(plain("앞 "), text("빨강 뒤", true)), paragraph(plain("고친 줄"))];
    expect(await saved(before, after)).toEqual([
      paragraph(plain("새 줄")),
      paragraph(plain("앞 "), { ...text("빨강", true), color: "red" }, text(" 뒤", true)),
      paragraph(plain("고친 줄")),
    ]);
  });

  it("come back on a line that app made a heading, and not in one it made code", async () => {
    const heading = (...content: DocNode[]): DocNode => ({ type: "heading", attrs: { level: 2 }, content });
    const code = (...content: DocNode[]): DocNode => ({ type: "codeBlock", content });
    const lines = [paragraph(red("제목")), paragraph(red("코드"))];
    expect(await saved(lines, [heading(plain("제목")), code(plain("코드"))])).toEqual([
      heading(red("제목")),
      code(plain("코드")),
    ]);
  });

  it("tell lines with the same text apart by their order", async () => {
    const lines = [paragraph(text("물")), paragraph(red("물"))];
    expect(await saved(lines, [paragraph(plain("물")), paragraph(plain("물"))])).toEqual(lines);
  });

  it("stay off when an app that knows them took them off", async () => {
    const after = known(paragraph(text("빨강")), paragraph(text("둘째")));
    expect(await saved([paragraph(red("빨강")), paragraph(text("둘째"))], after)).toEqual(after);
  });

  it("come back in a 태스크's detail and in a 충돌 사본", async () => {
    const { asMe } = await twoOwners();
    const taskId = await asMe.mutation(api.tasks.create, { title: "여행", detail: JSON.stringify([paragraph(red("여권"))]) });
    const detail = JSON.stringify([paragraph(plain("여권")), paragraph(plain("약"))]);
    await asMe.mutation(api.tasks.saveDetail, { taskId, baseVersion: 0, detail, saveKey: "old" });
    const { task } = (await asMe.query(api.tasks.get, { taskId }))!;
    expect(JSON.parse(task.detail!)).toEqual([paragraph(red("여권")), paragraph(plain("약"))]);

    const noteId = await myNote(asMe);
    await asMe.mutation(api.notes.saveBody, { saveKey: "new", noteId, baseVersion: 1, doc: doc(paragraph(red("여권"))) });
    const late = { saveKey: "old", noteId, baseVersion: 1, doc: doc(paragraph(plain("여권")), paragraph(plain("늦은 글"))) };
    const refused = await asMe.mutation(api.notes.saveBody, late);
    if (refused.status !== "conflict") {
      throw new Error("taken");
    }
    const copy = JSON.parse((await asMe.query(api.notes.getBody, { noteId: refused.copyId })).doc);
    expect(copy.content[0]).toEqual(paragraph(red("여권")));
  });
});

describe("단순 체크박스 saved by an app from before them (ADR-0032)", () => {
  type Item = [line: string, checked?: boolean | null];
  /** `checked` left out is how that app writes every item. */
  const list = (...items: Item[]): DocNode => ({
    type: "bulletList",
    content: items.map(([line, checked]) => ({
      type: "listItem",
      ...(checked === undefined ? {} : { attrs: { checked } }),
      content: [paragraph(text(line))],
    })),
  });
  const itemsOf = (json: string): Item[] => {
    const items: Item[] = [];
    const walk = (node: DocNode) => {
      if (node.type === "listItem") {
        const checked = node.attrs?.checked as boolean | null | undefined;
        const line = node.content![0].content![0].text!;
        items.push(checked === undefined ? [line] : [line, checked]);
      }
      node.content?.forEach(walk);
    };
    walk(JSON.parse(json));
    return items;
  };

  async function saved(before: DocNode, after: DocNode) {
    const { asMe } = await twoOwners();
    const noteId = await myNote(asMe);
    await asMe.mutation(api.notes.saveBody, { saveKey: "new", noteId, baseVersion: 1, doc: doc(before) });
    const save = { key: "1", title: "내 노트", saveKey: "old", noteId, baseVersion: 2, doc: doc(after) };
    await asMe.mutation(api.notes.applyBody, save);
    return itemsOf((await asMe.query(api.notes.getBody, { noteId })).doc);
  }

  it("keeps their boxes and ticks around what that app changed", async () => {
    const before = list(["여권", true], ["메모", null], ["충전기", false]);
    expect(await saved(before, list(["새 줄"], ["여권"], ["메모"], ["충전기"]))).toEqual([
      ["새 줄", null],
      ["여권", true],
      ["메모", null],
      ["충전기", false],
    ]);
  });

  it("tells lines with the same text apart by their order, and leaves a line that app changed a bullet", async () => {
    const before = list(["물", null], ["물", true], ["약", true]);
    expect(await saved(before, list(["물"], ["물"], ["감기약"]))).toEqual([
      ["물", null],
      ["물", true],
      ["감기약", null],
    ]);
  });

  it("knows a line by the 노트 it links to and the image it shows", () => {
    const item = (node: DocNode, checked?: boolean): DocNode => ({
      type: "listItem",
      ...(checked === undefined ? {} : { attrs: { checked } }),
      content: [paragraph(node)],
    });
    const linkTo = (target: string) => ({ type: "wikiLink", attrs: { target, noteId: "n1" } });
    const image = (src: string) => ({ type: "image", attrs: { src } });
    const last = { type: "doc", content: [item(linkTo("회의"), true), item(image("a"), true), item(image("b"), false)] };
    const next = { type: "doc", content: [item(linkTo("회의록")), item(image("b"))] };

    const checks = withPlainChecks(next, last).content!.map((node) => node.attrs?.checked);
    expect(checks).toEqual([true, false]);
  });

  it("takes the word of an app that knows them that one is a bullet now", async () => {
    expect(await saved(list(["여권", true]), list(["여권", null]))).toEqual([["여권", null]]);
  });

  it("keeps them in a 충돌 사본 and in a 태스크's detail too", async () => {
    const { asMe } = await twoOwners();
    const noteId = await myNote(asMe);
    const packed = list(["여권", true]);
    await asMe.mutation(api.notes.saveBody, { saveKey: "new", noteId, baseVersion: 1, doc: doc(packed) });
    const late = { saveKey: "old", noteId, baseVersion: 1, doc: doc(list(["여권"]), paragraph(text("늦은 글"))) };
    const refused = await asMe.mutation(api.notes.saveBody, late);
    if (refused.status !== "conflict") {
      throw new Error("taken");
    }
    expect(itemsOf((await asMe.query(api.notes.getBody, { noteId: refused.copyId })).doc)).toEqual([["여권", true]]);

    const taskId = await asMe.mutation(api.tasks.create, { title: "여행", detail: JSON.stringify([packed]) });
    const detail = JSON.stringify([list(["여권"], ["약"])]);
    await asMe.mutation(api.tasks.saveDetail, { taskId, baseVersion: 0, detail, saveKey: "old" });
    const { task } = (await asMe.query(api.tasks.get, { taskId }))!;
    expect(itemsOf(JSON.stringify({ type: "doc", content: JSON.parse(task.detail!) }))).toEqual([
      ["여권", true],
      ["약", null],
    ]);
  });
});
