// convex/chatTools.ts
//
// How the 봇 reads a 대화 and answers in it, through the MCP route (ADR-0028).
// Both tools take a token with the 대화 permission, and a 소유자 who may chat.
//
// An answer names the last 말 it has read. A 말 that came while the 봇 was at
// work stays unanswered, and the tool hands it back.

import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { checkText, requireChat, unanswered, unfinished } from "./chats";
import { agentMutation, agentQuery, findOwned, type AgentQueryCtx } from "./owner";

/** How many of the newest 말 an agent reads: enough to go on from, short enough to read each time. */
export const READ_LIMIT = 50;

export const readChatArgs = { chat: v.string() };

export const read_chat = agentQuery({
  scope: "chat",
  args: readChatArgs,
  handler: async (ctx, args) => {
    const chat = await chatAt(ctx, args.chat);
    const newest = await ctx.db
      .query("chatMessages")
      .withIndex("by_chat", (q) => q.eq("chatId", chat._id))
      .order("desc")
      .take(READ_LIMIT + 1);
    return {
      chat: chat._id,
      title: chat.title,
      hasEarlier: newest.length > READ_LIMIT,
      messages: newest.slice(0, READ_LIMIT).reverse().map(describe),
      unanswered: (await unanswered(ctx, chat._id)).map((message) => message._id),
    };
  },
});

export const replyChatArgs = {
  chat: v.string(),
  upTo: v.string(),
  text: v.string(),
  done: v.optional(v.boolean()),
};

export const reply_chat = agentMutation({
  scope: "chat",
  args: replyChatArgs,
  handler: async (ctx, args) => {
    const chat = await chatAt(ctx, args.chat);
    const text = checkText(args.text);
    const asked = await unanswered(ctx, chat._id);
    const last = asked.find((message) => message._id === args.upTo);
    if (last === undefined) {
      throw new Error(`upTo names no unanswered message of this chat: ${args.upTo}. Someone may have answered it already.`);
    }
    const isDone = args.done ?? true;
    const now = Date.now();

    const written = { author: ctx.author, text, status: isDone ? "done" : "waiting", updatedAt: now } as const;
    const draft = await unfinished(ctx, chat._id);
    if (draft !== undefined && draft._creationTime > last._creationTime) {
      await ctx.db.patch(draft._id, written);
    } else {
      // An answer stands below the 말 it answers, not where progress on an earlier one did.
      if (draft !== undefined) await ctx.db.delete(draft._id);
      await ctx.db.insert("chatMessages", { userId: ctx.owner._id, chatId: chat._id, from: "bot", ...written });
    }
    for (const message of asked) {
      if (message._creationTime > last._creationTime) continue;
      // A call that seemed to fail reached the 봇 after all, if it is writing.
      await ctx.db.patch(message._id, { status: isDone ? "done" : "waiting", failure: undefined });
    }
    await ctx.db.patch(chat._id, { updatedAt: now });
    return { unanswered: asked.filter((message) => message._creationTime > last._creationTime).map(describe) };
  },
});

async function chatAt(ctx: AgentQueryCtx, id: string): Promise<Doc<"chats">> {
  requireChat(ctx.owner);
  const chat = await findOwned(ctx, "chats", id);
  if (chat === null) throw new Error(`No such chat: ${id}. The owner may have deleted it.`);
  return chat;
}

const describe = (message: Doc<"chatMessages">) => ({
  id: message._id,
  // Apart from the name, which a 토큰 is free to set to "owner".
  from: message.from,
  ...(message.from === "bot" ? { author: message.author } : {}),
  text: message.text,
  done: message.status === "done",
  at: new Date(message._creationTime).toISOString(),
});
