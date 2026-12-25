/// <reference types="vite/client" />
/**
 * Edits sent by key (ADR-0026): each is applied once however often it
 * arrives, and none is lost to, or put over, what was saved elsewhere.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";
import { APPLIED_EDIT_RETENTION_MS } from "./appliedEdits.ts";
import { identityOf, twoOwners } from "./fixtures.test.ts";
import { BODY_MAX_BYTES } from "./noteDoc.ts";

const doc = (text: string) =>
  JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });

async function setup() {
  const owners = await twoOwners();
  const { asMe, t } = owners;
  const noteId = (await asMe.mutation(api.notes.create, { title: "회의" })) as Id<"notes">;
  const edit = { key: "k1", noteId, title: "회의", baseVersion: 1, doc: doc("하나"), saveKey: "s1" };
  const body = () => asMe.query(api.notes.getBody, { noteId });
  const notes = () => asMe.query(api.notes.list, {});
  const applied = () => t.run(async (ctx) => (await ctx.db.query("appliedEdits").collect()).length);
  return { ...owners, noteId, edit, body, notes, applied };
}

describe("notes.applyBody", () => {
  it("applies a key once, and answers it the same after others have saved", async () => {
    const { asMe, noteId, edit, body, notes } = await setup();
    const first = await asMe.mutation(api.notes.applyBody, edit);
    await asMe.mutation(api.notes.saveBody, { noteId, baseVersion: 2, doc: doc("다른 기기"), saveKey: "s2" });

    expect(await asMe.mutation(api.notes.applyBody, edit)).toEqual(first);
    expect(first).toEqual({ status: "saved", version: 2 });
    expect(await body()).toEqual({ doc: doc("다른 기기"), version: 3 });
    expect(await notes()).toHaveLength(1);
  });

  it("puts an edit made on an older version in one 충돌 사본", async () => {
    const { asMe, noteId, edit, body, notes } = await setup();
    await asMe.mutation(api.notes.saveBody, { noteId, baseVersion: 1, doc: doc("다른 기기"), saveKey: "s2" });
    const first = await asMe.mutation(api.notes.applyBody, edit);
    await asMe.mutation(api.notes.applyBody, edit);
    const second = await asMe.mutation(api.notes.applyBody, { ...edit, key: "k2", doc: doc("하나 둘") });

    expect(first).toMatchObject({ status: "copied", isNoteGone: false });
    expect(second).toEqual(first);
    expect((await body()).doc).toBe(doc("다른 기기"));
    expect(await notes()).toHaveLength(2);
    const { copyId } = first as { copyId: Id<"notes"> };
    expect((await asMe.query(api.notes.getBody, { noteId: copyId })).doc).toBe(doc("하나 둘"));
  });

  it("puts what was written in a 노트 deleted meanwhile in a copy named after it", async () => {
    const { asMe, noteId, edit, notes } = await setup();
    await asMe.mutation(api.notes.remove, { noteId });
    expect(await asMe.mutation(api.notes.applyBody, edit)).toMatchObject({ status: "copied", isNoteGone: true });
    expect(await notes()).toMatchObject([{ title: "회의 (충돌 사본)" }]);
  });

  it("keeps no key of an edit it failed on, so it can be cut down and sent again", async () => {
    const { asMe, edit, body, applied } = await setup();
    await expect(asMe.mutation(api.notes.applyBody, { ...edit, doc: doc("가".repeat(BODY_MAX_BYTES)) })).rejects.toThrow(
      "too large",
    );
    expect(await applied()).toBe(0);
    await asMe.mutation(api.notes.applyBody, edit);
    expect((await body()).doc).toBe(doc("하나"));
  });

  it("never touches a stranger's 노트, nor answers from their key", async () => {
    const { t, them, asMe, edit, body } = await setup();
    await asMe.mutation(api.notes.applyBody, edit);
    const asThem = t.withIdentity(identityOf(them));
    expect(await asThem.mutation(api.notes.applyBody, edit)).toMatchObject({ status: "copied", isNoteGone: true });
    expect(await body()).toMatchObject({ version: 2 });
  });
});

describe("notes.applyTitle", () => {
  const title = async (asMe: Awaited<ReturnType<typeof setup>>["asMe"], noteId: Id<"notes">) =>
    (await asMe.query(api.notes.get, { noteId })).title;

  it("renames from the title seen, once", async () => {
    const { asMe, noteId } = await setup();
    const edit = { key: "k1", noteId, from: "회의", to: "주간 회의" };
    expect(await asMe.mutation(api.notes.applyTitle, edit)).toEqual({ status: "renamed" });
    await asMe.mutation(api.notes.update, { noteId, title: "회의" });
    expect(await asMe.mutation(api.notes.applyTitle, edit)).toEqual({ status: "renamed" });
    expect(await title(asMe, noteId)).toBe("회의");
  });

  it("leaves a title given elsewhere, and answers with it", async () => {
    const { asMe, noteId } = await setup();
    await asMe.mutation(api.notes.update, { noteId, title: "먼저" });
    for (const [key, from] of [
      ["k1", "회의"],
      ["k2", null],
    ] as const) {
      const edit = { key, noteId, from, to: "나중" };
      expect(await asMe.mutation(api.notes.applyTitle, edit)).toEqual({ status: "kept", title: "먼저" });
    }
    expect(await title(asMe, noteId)).toBe("먼저");
    expect(await asMe.mutation(api.notes.applyTitle, { key: "k3", noteId, from: null, to: "먼저" })).toEqual({
      status: "renamed",
    });
  });

  it("says so when the 노트 is gone", async () => {
    const { asMe, noteId } = await setup();
    await asMe.mutation(api.notes.remove, { noteId });
    expect(await asMe.mutation(api.notes.applyTitle, { key: "k1", noteId, from: "회의", to: "나중" })).toEqual({
      status: "kept",
      title: null,
    });
  });
});

describe("applied keys", () => {
  afterEach(() => void vi.useRealTimers());

  it("are forgotten once the retention has passed, and not before", async () => {
    vi.useFakeTimers();
    const { t, asMe, edit, applied } = await setup();
    await asMe.mutation(api.notes.applyBody, edit);
    vi.setSystemTime(Date.now() + APPLIED_EDIT_RETENTION_MS - 1000);
    await t.mutation(internal.crons.purgeAppliedEdits, {});
    expect(await applied()).toBe(1);
    vi.setSystemTime(Date.now() + 2000);
    await t.mutation(internal.crons.purgeAppliedEdits, {});
    expect(await applied()).toBe(0);
  });
});
