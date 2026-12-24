/// <reference types="vite/client" />
/**
 * Shared fixtures for the backend tests — the one place that knows what
 * "두 소유자, 하나는 남" looks like.
 *
 * WHY THE `.test.ts` NAME WHEN THERE ARE NO TESTS HERE:
 * Convex bundles every file under convex/ into the deployment except
 * `*.test.ts`. A plain `convex/fixtures.ts` importing `convex-test` therefore
 * ships the test library to production. Naming it `*.test.ts` keeps it out of
 * the deployment; `vitest.config.ts` excludes it from suite collection so the
 * runner doesn't fail looking for tests inside it. Importing it from the real
 * test files works either way.
 *
 * The document literals live here on purpose: adding a required field to a
 * table should break one fixture, not three.
 */
import { convexTest } from "convex-test";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { DocNode } from "./noteDoc";
import schema from "./schema";
import { hashToken, newToken, type TokenScope } from "./tokenHash";

// Resolved relative to convex/, the same as in each test file.
const modules = import.meta.glob("./**/*.*s");

type TestConvex = ReturnType<typeof convexTest>;

/**
 * Build the identity Convex Auth would hand a signed-in 사용자 (ADR-0007).
 *
 * The library packs `<userId>|<sessionId>` into the token's `sub` claim, and
 * `getAuthUserId()` — the one call `convex/owner.ts` makes — reads back the
 * first half. Nothing in this codebase reads the session half yet, so it is a
 * literal marker rather than a real `authSessions` id; the day something calls
 * `getAuthSessionId()`, this is the line that has to grow up.
 *
 * Identities are derived from the id rather than fixed strings because under
 * Convex Auth the `users` document IS the identity — there is no longer a
 * `tokenIdentifier` column to agree on in advance.
 */
export function identityOf(userId: Id<"users">) {
  return { subject: `${userId}|session` };
}

/**
 * A backend seeded with two 소유자 — the caller and a stranger — and nothing
 * else. `asMe` is the caller's handle; `them` owns everything a test wants to
 * be refused.
 */
export async function twoOwners({ transactionLimits = false } = {}) {
  const t = convexTest({ schema, modules, transactionLimits });
  const { me, them } = await t.run(async (ctx) => ({
    me: await ctx.db.insert("users", { name: "나" }),
    them: await ctx.db.insert("users", { name: "남" }),
  }));

  return {
    t,
    asMe: t.withIdentity(identityOf(me)),
    me,
    them,
  };
}

/** Seed a 폴더 owned by `owner`. */
export async function seedFolder(t: TestConvex, owner: Id<"users">, name = "남의 폴더"): Promise<Id<"folders">> {
  return await t.run(async (ctx) => await ctx.db.insert("folders", { userId: owner, name, sortOrder: 0 }));
}

/** Seed a 노트 owned by `owner`, its body one paragraph of `text`. */
export async function seedNote(
  t: TestConvex,
  owner: Id<"users">,
  { title = "남의 노트", text = "비밀" } = {},
): Promise<Id<"notes">> {
  return await t.run(async (ctx) => {
    const noteId = await ctx.db.insert("notes", {
      userId: owner,
      title,
      tags: [],
      linkedNoteIds: [],
      isDailyNote: false,
      updatedAt: Date.now(),
    });
    const doc = JSON.stringify({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text }] }],
    });
    await ctx.db.insert("noteBodies", { userId: owner, noteId, doc, version: 1, text });
    return noteId;
  });
}

/** Seed a 태스크 owned by `owner`. */
export async function seedTask(t: TestConvex, owner: Id<"users">, title = "남의 태스크"): Promise<Id<"tasks">> {
  return await t.run(async (ctx) => {
    const now = Date.now();
    return await ctx.db.insert("tasks", {
      userId: owner,
      title,
      status: "todo",
      tags: [],
      sortOrder: 0,
      updatedAt: now,
    });
  });
}

/** Seed a stored file plus the 첨부 record that claims it for `owner`. */
export async function seedAttachment(
  t: TestConvex,
  owner: Id<"users">,
  noteId: Id<"notes">,
): Promise<{ attachment: Id<"attachments">; storageId: Id<"_storage"> }> {
  return await t.run(async (ctx) => {
    const storageId = await ctx.storage.store(new Blob(["남의 파일"]));
    const attachment = await ctx.db.insert("attachments", {
      userId: owner,
      noteId,
      storageId,
      fileName: "secret.png",
      mimeType: "image/png",
      size: 9,
    });
    return { attachment, storageId };
  });
}

export const textNode = (value: string, ...marks: string[]): DocNode => ({
  type: "text",
  text: value,
  ...(marks.length > 0 ? { marks: marks.map((type) => ({ type })) } : {}),
});
export const paragraph = (...content: (DocNode | string)[]): DocNode => ({
  type: "paragraph",
  ...(content.length > 0 ? { content: content.map((node) => (typeof node === "string" ? textNode(node) : node)) } : {}),
});

/** 나, with an agent that holds a token of mine and calls the tools through POST /mcp. */
export async function agent(
  { scopes, transactionLimits }: { scopes?: TokenScope[]; transactionLimits?: boolean } = { scopes: ["notes"] },
) {
  const setup = await twoOwners({ transactionLimits });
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
