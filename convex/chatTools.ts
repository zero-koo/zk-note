// convex/chatTools.ts
//
// How the 봇 reads a 대화 and answers in it, through the MCP route (ADR-0028).
// Both tools take a token with the 대화 permission, and a 소유자 who may chat.
//
// An answer names the last 말 it has read. A 말 that came while the 봇 was at
// work stays unanswered, and the tool hands it back.
//
// Between the two, the tools the 봇 calls say what it is doing, and the 대화 it
// read last shows that. The 봇 is asked for nothing more: `mcp.ts` records it.

import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel.js";
import { BOT_SILENT_MS, botActivityValidator } from "./chatStatus.ts";
import { checkText, mayChat, requireChat, unanswered, unfinished } from "./chats.ts";
import { type AgentQueryCtx, agentMutation, agentQuery, findOwned } from "./owner.ts";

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
      if (draft !== undefined) {
        await ctx.db.delete(draft._id);
      }
      await ctx.db.insert("chatMessages", { userId: ctx.owner._id, chatId: chat._id, from: "bot", ...written });
    }
    for (const message of asked) {
      if (message._creationTime > last._creationTime) {
        continue;
      }
      // A call that seemed to fail reached the 봇 after all, if it is writing.
      await ctx.db.patch(message._id, { status: isDone ? "done" : "waiting", failure: undefined });
    }
    const left = asked.filter((message) => message._creationTime > last._creationTime);
    const isAtWork = !isDone || left.length > 0;
    await ctx.db.patch(chat._id, {
      updatedAt: now,
      ...(isDone ? { answeredAt: now } : {}),
      activity: isAtWork ? { kind: "thinking", author: ctx.author, at: now } : undefined,
    });
    return { unanswered: left.map(describe) };
  },
});

/** The same work goes on this long before it is written down again. */
const ACTIVITY_REPEAT_MS = 10_000;
/** How many 대화, the latest first, are looked through for the one the 봇 is at. */
const ACTIVE_CHATS = 10;

/** Notes what the 봇 is doing, on `chat` as it reads that one, else on the one it read last. */
export const record_activity = agentMutation({
  scope: "chat",
  args: { kind: botActivityValidator, chat: v.optional(v.string()) },
  handler: async (ctx, { kind, chat: id }) => {
    if (!mayChat(ctx.owner)) {
      return;
    }
    const now = Date.now();
    const chat = id === undefined ? await chatAtWork(ctx, now) : await findOwned(ctx, "chats", id);
    if (chat === null) {
      return;
    }
    if (id !== undefined) {
      const asked = await unanswered(ctx, chat._id);
      if (asked.length === 0) {
        return;
      }
      // It read them, so the call that seemed to fail reached it.
      for (const { _id, status } of asked) {
        if (status === "failed") {
          await ctx.db.patch(_id, { status: "waiting", failure: undefined });
        }
      }
    }
    const last = chat.activity;
    if (last?.kind === kind && last.author === ctx.author && now - last.at < ACTIVITY_REPEAT_MS) {
      return;
    }
    await ctx.db.patch(chat._id, { activity: { kind, author: ctx.author, at: now } });
  },
});

/** The 대화 this token read last and has yet to answer. One left silent is over: the token may be at other work. */
async function chatAtWork(ctx: AgentQueryCtx, now: number): Promise<Doc<"chats"> | null> {
  const latest = await ctx.db
    .query("chats")
    .withIndex("by_user_and_updated", (q) => q.eq("userId", ctx.owner._id))
    .order("desc")
    .take(ACTIVE_CHATS);
  const seen = (chat: Doc<"chats">) => (chat.activity?.author === ctx.author ? chat.activity.at : 0);
  return latest.filter((chat) => now - seen(chat) < BOT_SILENT_MS).sort((a, b) => seen(b) - seen(a))[0] ?? null;
}

async function chatAt(ctx: AgentQueryCtx, id: string): Promise<Doc<"chats">> {
  requireChat(ctx.owner);
  const chat = await findOwned(ctx, "chats", id);
  if (chat === null) {
    throw new Error(`No such chat: ${id}. The owner may have deleted it.`);
  }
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
