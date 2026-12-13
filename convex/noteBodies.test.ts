/// <reference types="vite/client" />
/**
 * 노트 bodies (ADR-0014): one ProseMirror JSON document per 노트, saved only
 * when the save names the current version, with search text and links
 * derived on the server.
 */
import { describe, it, expect } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { seedNote, twoOwners } from "./fixtures.test";
import { BODY_MAX_BYTES, type DocNode } from "./noteDoc";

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
  if (depth > 1) item.content!.push(nestedList(depth - 1));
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

    expect(body).toMatchObject({ kind: "doc", version: 1 });
  });

  it("saves the document as a string and raises the version", async () => {
    const { t, asMe } = await twoOwners();
    const noteId = await myNote(asMe);
    const deep = doc(nestedList(4));

    const result = await asMe.mutation(api.notes.saveBody, { noteId, baseVersion: 1, doc: deep });

    expect(result).toEqual({ status: "saved", version: 2 });
    expect(await asMe.query(api.notes.getBody, { noteId })).toEqual({
      kind: "doc",
      doc: deep,
      version: 2,
    });
    const stored = await t.run(async (ctx) => await ctx.db.query("noteBodies").first());
    expect(typeof stored?.doc).toBe("string");
  });

  it("refuses a save from a stale version and writes nothing", async () => {
    const { asMe } = await twoOwners();
    const noteId = await myNote(asMe);
    await asMe.mutation(api.notes.saveBody, { noteId, baseVersion: 1, doc: doc(paragraph(text("먼저"))) });

    const result = await asMe.mutation(api.notes.saveBody, {
      noteId,
      baseVersion: 1,
      doc: doc(paragraph(text("나중"))),
    });

    expect(result).toEqual({ status: "conflict", version: 2 });
    const body = await asMe.query(api.notes.getBody, { noteId });
    expect(body).toMatchObject({ version: 2, doc: doc(paragraph(text("먼저"))) });
  });

  it("refuses a body that is not a document", async () => {
    const { asMe } = await twoOwners();
    const noteId = await myNote(asMe);

    await expect(
      asMe.mutation(api.notes.saveBody, { noteId, baseVersion: 1, doc: "# 마크다운" }),
    ).rejects.toThrow(/not JSON/);
    await expect(
      asMe.mutation(api.notes.saveBody, { noteId, baseVersion: 1, doc: "[]" }),
    ).rejects.toThrow(/not a document/);
  });

  it("refuses a body past the size limit", async () => {
    const { asMe } = await twoOwners();
    const noteId = await myNote(asMe);
    const big = doc(paragraph(text("가".repeat(BODY_MAX_BYTES / 3))));

    await expect(
      asMe.mutation(api.notes.saveBody, { noteId, baseVersion: 1, doc: big }),
    ).rejects.toThrow(/too large/);
  });

  it("saves a body of nearly all text up to the limit, still found by its opening words", async () => {
    const { asMe } = await twoOwners();
    const noteId = await myNote(asMe);
    const nearLimit = doc(paragraph(text(`첫머리 ${"가".repeat(BODY_MAX_BYTES / 3 - 100)}`)));

    const result = await asMe.mutation(api.notes.saveBody, { noteId, baseVersion: 1, doc: nearLimit });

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

    await expect(asMe.query(api.notes.getBody, { noteId: theirs })).rejects.toThrow(
      /not found or not owned/i,
    );
  });

  it("refuses to save another 소유자's 노트", async () => {
    const { t, asMe, them } = await twoOwners();
    const theirs = await seedNote(t, them);

    await expect(
      asMe.mutation(api.notes.saveBody, { noteId: theirs, baseVersion: 0, doc: doc() }),
    ).rejects.toThrow(/not found or not owned/i);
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
    await seedNote(t, them, { content: "비밀" });
    await asMe.mutation(api.notes.saveBody, {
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
    const tagged = (await asMe.mutation(api.notes.create, {
      title: "태그 있는 노트",
      tags: ["일기"],
    })) as Id<"notes">;
    const plain = await myNote(asMe, "태그 없는 노트");
    for (const noteId of [tagged, plain]) {
      await asMe.mutation(api.notes.saveBody, { noteId, baseVersion: 1, doc: doc(paragraph(text("비밀"))) });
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
    await asMe.mutation(api.notes.saveBody, { noteId, baseVersion: 1, doc: doc(paragraph(text("본문 글자"))) });

    const listed = JSON.stringify([
      await asMe.query(api.notes.list, {}),
      await asMe.query(api.tree.get, {}),
    ]);

    expect(listed).not.toContain("본문 글자");
  });
});

describe("moving a markdown 노트 over (ADR-0014)", () => {
  it("serves the markdown of a 노트 with no body, then the document once it is saved at version 0", async () => {
    const { t, me, asMe } = await twoOwners();
    const noteId = await seedNote(t, me, { title: "옛 노트", content: "# 옛 본문" });

    expect(await asMe.query(api.notes.getBody, { noteId })).toEqual({
      kind: "markdown",
      markdown: "# 옛 본문",
    });

    const moved = doc({ type: "heading", attrs: { level: 1 }, content: [text("옛 본문")] });
    expect(
      await asMe.mutation(api.notes.saveBody, { noteId, baseVersion: 0, doc: moved }),
    ).toEqual({ status: "saved", version: 1 });
    expect(await asMe.query(api.notes.getBody, { noteId })).toEqual({
      kind: "doc",
      doc: moved,
      version: 1,
    });
  });

  it("lets only one device move a 노트 over", async () => {
    const { t, me, asMe } = await twoOwners();
    const noteId = await seedNote(t, me, { content: "옛 본문" });
    await asMe.mutation(api.notes.saveBody, { noteId, baseVersion: 0, doc: doc() });

    const second = await asMe.mutation(api.notes.saveBody, { noteId, baseVersion: 0, doc: doc() });

    expect(second).toEqual({ status: "conflict", version: 1 });
  });
});
