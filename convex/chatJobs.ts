// convex/chatJobs.ts
//
// What a change to a 대화 leaves for the scheduler (ADR-0027). These run with
// no caller, so they are internal functions outside the 소유자 wrapper (ADR-0002).

import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";

const PURGE_BATCH = 100;

/** Delete the 말 of a deleted 대화, a batch at a time. */
export const purgeMessages = internalMutation({
  args: { chatId: v.id("chats") },
  handler: async (ctx, { chatId }) => {
    const batch = await ctx.db
      .query("chatMessages")
      .withIndex("by_chat", (q) => q.eq("chatId", chatId))
      .take(PURGE_BATCH);
    for (const message of batch) await ctx.db.delete(message._id);
    if (batch.length === PURGE_BATCH) await ctx.scheduler.runAfter(0, internal.chatJobs.purgeMessages, { chatId });
  },
});
