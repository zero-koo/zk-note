// convex/fileTickets.ts
//
// The addresses an agent moves a file through (ADR-0041). A tool gives one,
// `/files/<ticket>`, and the bytes go through the routes in `fileRoutes.ts`.
// The ticket in it is the whole right to use it: random, kept only as a hash,
// good for `TICKET_MS`, and for one thing: reading the 첨부 one 노트 shows, or
// making one 첨부 of the file sent.
//
// WRAPPER NOTE (ADR-0002): whoever calls an address shows no identity and no
// token. The functions here resolve the 소유자 from the ticket, and look at the
// API 토큰 it was given to each time: revoked, its addresses are gone with it.

import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { createAttachment } from "./attachments";
import { findLiveNote } from "./notes";
import { findOwned, type AgentMutationCtx, type Owner } from "./owner";

/** Long enough to send the largest file over a slow line, short enough to be worth little once it leaks. */
export const TICKET_MS = 10 * 60 * 1000;

/** The largest file that goes through an address: what the app takes offline too (ADR-0026), and an HTTP action holds in memory. */
export const FILE_MAX_BYTES = 20 * 1024 * 1024;

export async function giveTicket(
  ctx: AgentMutationCtx,
  hash: string,
  use: Doc<"fileTickets">["use"],
): Promise<{ expiresAt: number }> {
  const expiresAt = Date.now() + TICKET_MS;
  await ctx.db.insert("fileTickets", { userId: ctx.owner._id, tokenId: ctx.tokenId, hash, expiresAt, use });
  return { expiresAt };
}

/** The ticket `hash` is of and its 소유자, or `null`: never given, expired at `now`, or its API 토큰 revoked or without 노트. */
async function liveTicket(
  ctx: QueryCtx | MutationCtx,
  { hash, now }: { hash: string; now: number },
): Promise<{ ticket: Doc<"fileTickets">; owner: Owner } | null> {
  const ticket = await ctx.db
    .query("fileTickets")
    .withIndex("by_hash", (q) => q.eq("hash", hash))
    .unique();
  if (ticket === null || ticket.expiresAt <= now) return null;
  const token = await ctx.db.get(ticket.tokenId);
  const owner = await ctx.db.get(ticket.userId);
  return owner === null || !token?.scopes?.includes("notes") ? null : { ticket, owner };
}

const asked = { hash: v.string(), now: v.number() };

/** The file an address reads, or `null`. The 노트 must show the 첨부 still, outside the 휴지통. */
export const fileToRead = internalQuery({
  args: { ...asked, file: v.string() },
  handler: async (
    ctx,
    { file, ...ticketOf },
  ): Promise<{ storageId: Id<"_storage">; fileName: string; mimeType: string } | null> => {
    const live = await liveTicket(ctx, ticketOf);
    if (live === null || live.ticket.use.kind !== "read") return null;
    const as = { ...ctx, owner: live.owner };
    const note = await findLiveNote(as, live.ticket.use.noteId);
    const attachment = await findOwned(as, "attachments", file);
    if (note === null || attachment === null) return null;
    // Bounded by the 첨부 one body can hold.
    const shown = await ctx.db
      .query("attachmentRefs")
      .withIndex("by_holder", (q) => q.eq("holderId", note._id))
      .collect();
    if (!shown.some(({ attachmentId }) => attachmentId === attachment._id)) return null;
    const { storageId, fileName, mimeType } = attachment;
    return { storageId, fileName, mimeType };
  },
});

/** The file an address takes, and the 첨부 it has made already. `null` when it takes none. */
export const uploadOf = internalQuery({
  args: asked,
  handler: async (ctx, args): Promise<{ mimeType: string; attachmentId: Id<"attachments"> | null } | null> => {
    const live = await liveTicket(ctx, args);
    if (live?.ticket.use.kind !== "upload") return null;
    const { mimeType, attachmentId = null } = live.ticket.use;
    return { mimeType, attachmentId };
  },
});

/**
 * Make the 첨부 an address was given for of the file stored for it. One address
 * makes one: a second file, sent at the same moment, is deleted. Until a body
 * shows it, it is an orphan like any upload (ADR-0019).
 */
export const finishUpload = internalMutation({
  args: { ...asked, storageId: v.id("_storage"), size: v.number() },
  handler: async (ctx, { storageId, size, ...ticketOf }): Promise<{ attachmentId: Id<"attachments"> } | null> => {
    const live = await liveTicket(ctx, ticketOf);
    const use = live?.ticket.use;
    if (live === null || use?.kind !== "upload" || use.attachmentId !== undefined) {
      await ctx.storage.delete(storageId);
      return use?.kind === "upload" && use.attachmentId !== undefined ? { attachmentId: use.attachmentId } : null;
    }
    const { fileName, mimeType } = use;
    const attachmentId = await createAttachment({ ...ctx, owner: live.owner }, { storageId, fileName, mimeType, size });
    await ctx.db.patch(live.ticket._id, { use: { ...use, attachmentId } });
    return { attachmentId };
  },
});
