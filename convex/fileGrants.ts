// convex/fileGrants.ts
//
// The addresses an agent moves a file through (ADR-0041). A tool gives one,
// `/files/<secret>`, and the bytes go through the routes in `fileRoutes.ts`.
// The secret in it is the whole right to use it: random, kept only as a hash.
// The grant kept under that says what the address is good for: for `GRANT_MS`, reading the 첨부 one 노트 shows, or
// making one 첨부 of the file sent.
//
// WRAPPER NOTE (ADR-0002): whoever calls an address shows no identity and no
// token. The functions here resolve the 소유자 from the grant, and look at the
// API 토큰 it was given to each time: revoked, its addresses are gone with it.

import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel.js";
import { internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server.js";
import { createAttachment } from "./attachments.ts";
import { reachableNote } from "./noteTools.ts";
import { type AgentMutationCtx, findOwned, type Owner } from "./owner.ts";
import { internalMutation } from "./trackedDb.ts";

/** Long enough to send the largest file over a slow line, short enough to be worth little once it leaks. */
export const GRANT_MS = 10 * 60 * 1000;

/** The largest file that goes through an address: what the app takes offline too (ADR-0026), and an HTTP action holds in memory. */
export const FILE_MAX_BYTES = 20 * 1024 * 1024;

const MIME_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,99}$/u;

/** Whether `type` is one with nothing after it. The app stores what a device said, which may be anything. */
export const isMimeType = (type: string): boolean => MIME_TYPE.test(type);

/** How many addresses one API 토큰 may have at a time, so that a leaked one cannot fill the storage at once. */
export const LIVE_GRANTS_MAX = 100;

/** Let the address whose secret hashes to `hash` be used for `use`. */
export async function grantFile(
  ctx: AgentMutationCtx,
  hash: string,
  use: Doc<"fileGrants">["use"],
): Promise<{ expiresAt: number }> {
  const now = Date.now();
  const live = await ctx.db
    .query("fileGrants")
    .withIndex("by_token", (q) => q.eq("tokenId", ctx.tokenId).gt("expiresAt", now))
    .take(LIVE_GRANTS_MAX);
  if (live.length === LIVE_GRANTS_MAX) {
    throw new Error(`This token has ${LIVE_GRANTS_MAX} addresses that still work. Try again when some have expired.`);
  }
  const expiresAt = now + GRANT_MS;
  await ctx.db.insert("fileGrants", { userId: ctx.owner._id, tokenId: ctx.tokenId, hash, expiresAt, use });
  return { expiresAt };
}

/** The grant `hash` is of and its 소유자, or `null`: never given, expired at `now`, or its API 토큰 revoked or without 노트. */
async function liveGrant(
  ctx: QueryCtx | MutationCtx,
  { hash, now }: { hash: string; now: number },
): Promise<{ grant: Doc<"fileGrants">; owner: Owner } | null> {
  const grant = await ctx.db
    .query("fileGrants")
    .withIndex("by_hash", (q) => q.eq("hash", hash))
    .unique();
  if (grant === null || grant.expiresAt <= now) {
    return null;
  }
  const token = await ctx.db.get(grant.tokenId);
  const owner = await ctx.db.get(grant.userId);
  return owner === null || !token?.scopes?.includes("notes") ? null : { grant, owner };
}

const keyArgs = { hash: v.string(), now: v.number() };

/** The file an address reads, or `null`. The 노트 must show the 첨부 still, outside the 휴지통. Its size is that of what is stored. */
export const fileToRead = internalQuery({
  args: { ...keyArgs, file: v.string() },
  handler: async (
    ctx,
    { file, ...key },
  ): Promise<{ storageId: Id<"_storage">; fileName: string; mimeType: string; size: number } | null> => {
    const live = await liveGrant(ctx, key);
    if (live === null || live.grant.use.kind !== "read") {
      return null;
    }
    const as = { ...ctx, owner: live.owner };
    const note = await reachableNote(as, live.grant.use.noteId);
    const attachment = await findOwned(as, "attachments", file);
    if (note === null || attachment === null) {
      return null;
    }
    // Bounded by the 첨부 one body can hold.
    const shown = await ctx.db
      .query("attachmentRefs")
      .withIndex("by_holder", (q) => q.eq("holderId", note._id))
      .collect();
    if (!shown.some(({ attachmentId }) => attachmentId === attachment._id)) {
      return null;
    }
    const { storageId, fileName, mimeType } = attachment;
    const stored = await ctx.db.system.get(storageId);
    return stored && { storageId, fileName, mimeType, size: stored.size };
  },
});

/** The file an address takes, and the 첨부 it has made already. `null` when it takes none. */
export const uploadOf = internalQuery({
  args: keyArgs,
  handler: async (ctx, args): Promise<{ mimeType: string; attachmentId: Id<"attachments"> | null } | null> => {
    const live = await liveGrant(ctx, args);
    if (live?.grant.use.kind !== "upload") {
      return null;
    }
    const { mimeType, attachmentId = null } = live.grant.use;
    return { mimeType, attachmentId };
  },
});

/**
 * Make the 첨부 an address was given for of the file stored for it. One address
 * makes one: a second file, sent at the same moment, is deleted. Until a body
 * shows it, it is an orphan like any upload (ADR-0019).
 */
export const finishUpload = internalMutation({
  args: { ...keyArgs, storageId: v.id("_storage"), size: v.number() },
  handler: async (
    ctx,
    { storageId, size, ...key },
  ): Promise<{ attachmentId: Id<"attachments">; alreadyApplied: boolean } | null> => {
    const live = await liveGrant(ctx, key);
    const use = live?.grant.use;
    if (live === null || use?.kind !== "upload" || use.attachmentId !== undefined) {
      await ctx.storage.delete(storageId);
      return use?.kind === "upload" && use.attachmentId !== undefined
        ? { attachmentId: use.attachmentId, alreadyApplied: true }
        : null;
    }
    const { fileName, mimeType } = use;
    const attachmentId = await createAttachment({ ...ctx, owner: live.owner }, { storageId, fileName, mimeType, size });
    await ctx.db.patch(live.grant._id, { use: { ...use, attachmentId } });
    return { attachmentId, alreadyApplied: false };
  },
});
