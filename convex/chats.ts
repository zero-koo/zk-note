// convex/chats.ts
//
// 대화 with the 봇 (ADR-0027). Only the 사용자 named in the deployment's
// `CHAT_ALLOWED_USER_IDS` may have any: anyone can sign in, and the 봇 works
// on the 소유자's own computer. Left empty, nobody may.
//
// A read answers `null` to anyone else, so a screen can say so. A change throws.

import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { CHAT_MESSAGE_LIMIT, CHAT_TEXT_MAX, LIST_LIMIT } from "./limits";
import { findOwned, getOwned, ownerMutation, ownerQuery, type Owner } from "./owner";

const TITLE_MAX = 60;

export function mayChat(owner: Owner): boolean {
  const allowed = (process.env.CHAT_ALLOWED_USER_IDS ?? "").split(",").map((id) => id.trim());
  return allowed.includes(owner._id);
}

function requireChat(owner: Owner): void {
  if (!mayChat(owner)) throw new Error("This user may not chat");
}

export const isAllowed = ownerQuery({
  args: {},
  handler: async (ctx) => mayChat(ctx.owner),
});

/** The 소유자's 대화, the one with the latest 말 first. */
export const list = ownerQuery({
  args: {},
  handler: async (ctx) => {
    if (!mayChat(ctx.owner)) return null;
    return await ctx.db
      .query("chats")
      .withIndex("by_user_and_updated", (q) => q.eq("userId", ctx.owner._id))
      .order("desc")
      .take(LIST_LIMIT);
  },
});

/** A 대화 and its newest 말, oldest first. `chatId` is any string because it comes from the URL. */
export const get = ownerQuery({
  args: { chatId: v.string() },
  handler: async (ctx, args) => {
    const chat = mayChat(ctx.owner) ? await findOwned(ctx, "chats", args.chatId) : null;
    if (chat === null) return null;
    const newest = await ctx.db
      .query("chatMessages")
      .withIndex("by_chat", (q) => q.eq("chatId", chat._id))
      .order("desc")
      .take(CHAT_MESSAGE_LIMIT + 1);
    return {
      chat,
      messages: newest.slice(0, CHAT_MESSAGE_LIMIT).reverse(),
      hasEarlier: newest.length > CHAT_MESSAGE_LIMIT,
    };
  },
});

/** Say something to the 봇, in a new 대화 when none is named. Returns the 대화. */
export const send = ownerMutation({
  args: { chatId: v.optional(v.id("chats")), text: v.string() },
  handler: async (ctx, args): Promise<Id<"chats">> => {
    requireChat(ctx.owner);
    const text = checkText(args.text);
    const now = Date.now();
    const chatId =
      args.chatId === undefined
        ? await ctx.db.insert("chats", { userId: ctx.owner._id, title: titleOf(text), updatedAt: now })
        : (await getOwned(ctx, "chats", args.chatId))._id;
    await ctx.db.insert("chatMessages", {
      userId: ctx.owner._id,
      chatId,
      from: "owner",
      text,
      status: "failed",
      calledAt: now,
      failure: "not_connected",
    });
    await ctx.db.patch(chatId, { updatedAt: now });
    return chatId;
  },
});

/** Delete a 대화 and everything said in it, for good. */
export const remove = ownerMutation({
  args: { chatId: v.id("chats") },
  handler: async (ctx, args) => {
    requireChat(ctx.owner);
    const chat = await getOwned(ctx, "chats", args.chatId);
    await ctx.db.delete(chat._id);
    await ctx.scheduler.runAfter(0, internal.chatJobs.purgeMessages, { chatId: chat._id });
  },
});

export type ChatMessage = Doc<"chatMessages">;

function checkText(raw: string): string {
  const text = raw.trim();
  if (text === "") throw new Error("Message is empty");
  if (text.length > CHAT_TEXT_MAX) throw new Error(`Message is longer than ${CHAT_TEXT_MAX}`);
  return text;
}

/** The first line of what opened the 대화. */
function titleOf(text: string): string {
  const letters = [...text.split("\n", 1)[0].trim()];
  return letters.length > TITLE_MAX ? `${letters.slice(0, TITLE_MAX).join("")}…` : letters.join("");
}
