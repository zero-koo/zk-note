// convex/chats.ts
//
// 대화 with the 봇 (ADR-0027). Only the 사용자 named in the deployment's
// `CHAT_ALLOWED_USER_IDS` may have any: anyone can sign in, and the 봇 works
// on the 소유자's own computer. Left empty, nobody may.
//
// A read answers `null` to anyone else, so a screen can say so. A change throws.

import { v } from "convex/values";
import { internal } from "./_generated/api.js";
import type { Doc, Id } from "./_generated/dataModel.js";
import { botWebhook } from "./botWebhook.ts";
import { CHAT_MESSAGE_LIMIT, CHAT_TEXT_MAX, LIST_LIMIT } from "./limits.ts";
import { findOwned, getOwned, type Owner, type OwnerMutationCtx, ownerMutation, ownerQuery, type Reader } from "./owner.ts";

const TITLE_MAX = 60;

export function mayChat(owner: Owner): boolean {
  const allowed = (process.env.CHAT_ALLOWED_USER_IDS ?? "").split(",").map((id) => id.trim());
  return allowed.includes(owner._id);
}

export function requireChat(owner: Owner): void {
  if (!mayChat(owner)) {
    throw new Error("This user may not chat");
  }
}

export const isAllowed = ownerQuery({
  args: {},
  handler: async (ctx) => mayChat(ctx.owner),
});

/** The 소유자's 대화, the one with the latest 말 first. */
export const list = ownerQuery({
  args: {},
  handler: async (ctx) => {
    if (!mayChat(ctx.owner)) {
      return null;
    }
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
    if (chat === null) {
      return null;
    }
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
      status: "waiting",
      calledAt: now,
    });
    await ctx.db.patch(chatId, { updatedAt: now });
    await callBot(ctx, chatId);
    return chatId;
  },
});

/** The 소유자 has seen the answer finished at `answeredAt`, on any device. */
export const markRead = ownerMutation({
  args: { chatId: v.id("chats"), answeredAt: v.number() },
  handler: async (ctx, args) => {
    requireChat(ctx.owner);
    const chat = await findOwned(ctx, "chats", args.chatId);
    if (chat === null) {
      return;
    }
    const readAt = Math.min(args.answeredAt, chat.answeredAt ?? 0);
    if (readAt > (chat.readAt ?? 0)) {
      await ctx.db.patch(chat._id, { readAt });
    }
  },
});

/** Call the 봇 once more for what it has not answered. */
export const callAgain = ownerMutation({
  args: { chatId: v.id("chats") },
  handler: async (ctx, args) => {
    requireChat(ctx.owner);
    await callBot(ctx, (await getOwned(ctx, "chats", args.chatId))._id);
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

type OwnerMessage = Extract<ChatMessage, { from: "owner" }>;
type BotMessage = Extract<ChatMessage, { from: "bot" }>;

/** The 소유자's 말 the 봇 has yet to answer, oldest first. */
export async function unanswered(ctx: Pick<Reader, "db">, chatId: Id<"chats">): Promise<OwnerMessage[]> {
  const byStatus = await Promise.all(
    (["waiting", "failed"] as const).map((status) =>
      ctx.db
        .query("chatMessages")
        .withIndex("by_chat_and_status", (q) => q.eq("chatId", chatId).eq("status", status))
        .take(LIST_LIMIT),
    ),
  );
  return byStatus
    .flat()
    .filter((message) => message.from === "owner")
    .sort((a, b) => a._creationTime - b._creationTime);
}

/** What the 봇 is still writing. */
export async function unfinished(ctx: Pick<Reader, "db">, chatId: Id<"chats">): Promise<BotMessage | undefined> {
  const waiting = await ctx.db
    .query("chatMessages")
    .withIndex("by_chat_and_status", (q) => q.eq("chatId", chatId).eq("status", "waiting"))
    .take(LIST_LIMIT);
  return waiting.filter((message) => message.from === "bot").at(-1);
}

/** One call covers every unanswered 말, so they all wait on this one, those an earlier call failed too. */
async function callBot(ctx: OwnerMutationCtx, chatId: Id<"chats">): Promise<void> {
  const asked = await unanswered(ctx, chatId);
  if (asked.length === 0) {
    return;
  }
  const calledAt = Date.now();
  const isConnected = botWebhook() !== null;
  for (const message of asked) {
    await ctx.db.patch(
      message._id,
      isConnected
        ? { status: "waiting", calledAt, failure: undefined }
        : { status: "failed", calledAt, failure: "not_connected" },
    );
  }
  if (isConnected) {
    await ctx.scheduler.runAfter(0, internal.chatJobs.callBot, { chatId, calledAt });
  }
}

export function checkText(raw: string): string {
  const text = raw.trim();
  if (text === "") {
    throw new Error("Message is empty");
  }
  if (text.length > CHAT_TEXT_MAX) {
    throw new Error(`Message is longer than ${CHAT_TEXT_MAX}`);
  }
  return text;
}

/** The first line of what opened the 대화. */
function titleOf(text: string): string {
  const letters = [...text.split("\n", 1)[0].trim()];
  return letters.length > TITLE_MAX ? `${letters.slice(0, TITLE_MAX).join("")}…` : letters.join("");
}
