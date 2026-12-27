// convex/chatJobs.ts
//
// What a change to a 대화 leaves for the scheduler (ADR-0027). These run with
// no caller, so they are internal functions outside the 소유자 wrapper (ADR-0002).

import { v } from "convex/values";
import { internal } from "./_generated/api.js";
import { internalAction } from "./_generated/server.js";
import { botWebhook, callWebhook } from "./botWebhook.ts";
import { callFailureValidator } from "./chatStatus.ts";
import { unanswered, unfinished } from "./chats.ts";
import { internalMutation } from "./trackedDb.ts";

const PURGE_BATCH = 100;

/** Wake the 봇 for a 대화. It is told which one, and reads what was said through MCP (ADR-0028). */
export const callBot = internalAction({
  args: { chatId: v.id("chats"), calledAt: v.number() },
  handler: async (ctx, { chatId, calledAt }) => {
    const webhook = botWebhook();
    const failure = webhook === null ? "not_connected" : await callWebhook(webhook, `chat_${chatId}_${calledAt}`, { chatId });
    if (failure !== null) {
      await ctx.runMutation(internal.chatJobs.callFailed, { chatId, calledAt, failure });
    }
  },
});

/** Mark what waited on the call made at `calledAt`, unless it was answered or called for again since. A 봇 seen since was reached after all. */
export const callFailed = internalMutation({
  args: { chatId: v.id("chats"), calledAt: v.number(), failure: callFailureValidator },
  handler: async (ctx, { chatId, calledAt, failure }) => {
    const draft = await unfinished(ctx, chatId);
    const activity = (await ctx.db.get(chatId))?.activity;
    if (Math.max(draft?.updatedAt ?? 0, activity?.at ?? 0) >= calledAt) {
      return;
    }
    for (const message of await unanswered(ctx, chatId)) {
      if (message.calledAt === calledAt) {
        await ctx.db.patch(message._id, { status: "failed", failure });
      }
    }
  },
});

/** Delete the 말 of a deleted 대화, a batch at a time. */
export const purgeMessages = internalMutation({
  args: { chatId: v.id("chats") },
  handler: async (ctx, { chatId }) => {
    const batch = await ctx.db
      .query("chatMessages")
      .withIndex("by_chat", (q) => q.eq("chatId", chatId))
      .take(PURGE_BATCH);
    for (const message of batch) {
      await ctx.db.delete(message._id);
    }
    if (batch.length === PURGE_BATCH) {
      await ctx.scheduler.runAfter(0, internal.chatJobs.purgeMessages, { chatId });
    }
  },
});
