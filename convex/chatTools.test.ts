/// <reference types="vite/client" />
/**
 * Calling the 봇 and being answered (ADR-0028), driven as each side does it:
 * the 소유자 through the app's functions, the 봇 through its webhook and POST /mcp.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";
import { decodeSecret, sign } from "./botWebhook.ts";
import { identityOf, twoOwners } from "./fixtures.test.ts";
import { hashToken, newToken, type TokenScope } from "./tokenHash.ts";

const URL = "https://bot.test/hooks/wh_1/orcawh_key";
// Published by Standard Webhooks for its libraries' own tests; it opens nothing.
const SECRET = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw"; // gitleaks:allow
const webhook = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("CHAT_BOT_WEBHOOK_URL", URL);
  vi.stubEnv("CHAT_BOT_WEBHOOK_SECRET", SECRET);
  webhook.mockReset().mockImplementation(async () => Response.json({ callId: "call_1", status: "queued" }));
  vi.stubGlobal("fetch", webhook);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function chatting(scopes: TokenScope[] | undefined = ["chat"]) {
  const setup = await twoOwners();
  const { t, asMe, me, them } = setup;
  vi.stubEnv("CHAT_ALLOWED_USER_IDS", `${me},${them}`);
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
  /** A tool's result, or a throw carrying the error the 봇 would read. */
  const tool = async (name: string, args: Record<string, unknown>) => {
    const result = await rpc("tools/call", { name, arguments: args });
    if (result.isError) {
      throw new Error(result.content[0].text);
    }
    return result.structuredContent;
  };
  const say = async (text: string, chatId?: Id<"chats">) => {
    vi.advanceTimersByTime(1000);
    return await asMe.mutation(api.chats.send, { chatId, text });
  };
  const messages = async (chatId: Id<"chats">) =>
    (await asMe.query(api.chats.get, { chatId }))!.messages.map((message) => ({
      who: message.from === "owner" ? "나" : message.author,
      text: message.text,
      status: message.status,
    }));
  const calls = () => t.finishAllScheduledFunctions(vi.runAllTimers);
  return { ...setup, rpc, tool, say, messages, calls };
}

describe("calling the 봇", () => {
  it("signs as Standard Webhooks' own example does", async () => {
    const content = 'msg_p5jXN8AQM9LWM0D4loKWxJek.1614265330.{"test": 2432232314}';
    expect(await sign(decodeSecret(SECRET)!, content)).toBe("g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=");
  });

  it("sends the 대화's id and nothing that was said", async () => {
    const { say, calls } = await chatting();
    const chatId = await say("비밀 이야기");
    await calls();

    expect(webhook).toHaveBeenCalledTimes(1);
    const [url, init] = webhook.mock.calls[0];
    expect(url).toBe(URL);
    expect(JSON.parse(init!.body as string)).toEqual({ chatId });
    const headers = init!.headers as Record<string, string>;
    const signed = `${headers["webhook-id"]}.${headers["webhook-timestamp"]}.${init!.body as string}`;
    expect(headers["webhook-signature"]).toBe(`v1,${await sign(decodeSecret(SECRET)!, signed)}`);
  });

  it("calls again under a new id, which the receiver would otherwise drop", async () => {
    const { asMe, say, calls } = await chatting();
    const chatId = await say("안녕");
    await calls();
    vi.advanceTimersByTime(1);
    await asMe.mutation(api.chats.callAgain, { chatId });
    await calls();

    const ids = webhook.mock.calls.map(([, init]) => (init!.headers as Record<string, string>)["webhook-id"]);
    expect(new Set(ids).size).toBe(2);
  });

  it.each<[string, () => Promise<Response>, string]>([
    [
      "nothing answers",
      async () => {
        throw new Error(`cannot reach ${URL}`);
      },
      "unreachable",
    ],
    ["it is broken", async () => new Response("", { status: 503 }), "unreachable"],
    ["the signature or key is refused", async () => new Response("", { status: 401 }), "refused"],
    ["the automation is paused", async () => Response.json({ callId: "c", status: "paused" }), "refused"],
    ["the automation's filter leaves it out", async () => Response.json({ callId: "c", status: "ignored" }), "refused"],
  ])("says so when %s, and never logs the address", async (_label, answer, failure) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    webhook.mockImplementation(answer);
    const { asMe, say, calls } = await chatting();
    const chatId = await say("안녕");
    await calls();

    expect((await asMe.query(api.chats.get, { chatId }))!.messages[0]).toMatchObject({ status: "failed", failure });
    expect(JSON.stringify(log.mock.calls)).not.toContain("bot.test");
  });

  it("waits again for everything unanswered once one call gets through", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    webhook.mockRejectedValueOnce(new Error("down"));
    const { say, calls, messages } = await chatting();
    const chatId = await say("하나");
    await calls();
    await say("둘", chatId);
    await calls();

    expect((await messages(chatId)).map(({ status }) => status)).toEqual(["waiting", "waiting"]);
  });

  it("calls nobody when everything is answered", async () => {
    const { asMe, say, tool, calls } = await chatting();
    const chatId = await say("안녕");
    await calls();
    const { unanswered } = await tool("read_chat", { chat: chatId });
    await tool("reply_chat", { chat: chatId, upTo: unanswered[0], text: "네" });
    await asMe.mutation(api.chats.callAgain, { chatId });
    await calls();

    expect(webhook).toHaveBeenCalledTimes(1);
  });
});

describe("the 봇's answer", () => {
  it("shows its progress in one place, then the answer, under the token's name", async () => {
    const { say, tool, messages } = await chatting();
    const chatId = await say("배포해 줘");
    const read = await tool("read_chat", { chat: chatId });
    expect(read).toMatchObject({ title: "배포해 줘", messages: [{ from: "owner", text: "배포해 줘", done: false }] });
    const upTo = read.unanswered[0];

    await tool("reply_chat", { chat: chatId, upTo, text: "빌드하는 중", done: false });
    await tool("reply_chat", { chat: chatId, upTo, text: "올리는 중", done: false });
    expect(await messages(chatId)).toEqual([
      { who: "나", text: "배포해 줘", status: "waiting" },
      { who: "제로", text: "올리는 중", status: "waiting" },
    ]);

    expect(await tool("reply_chat", { chat: chatId, upTo, text: "배포했습니다" })).toEqual({ unanswered: [] });
    expect(await messages(chatId)).toEqual([
      { who: "나", text: "배포해 줘", status: "done" },
      { who: "제로", text: "배포했습니다", status: "done" },
    ]);
  });

  it("leaves a 말 that came meanwhile unanswered, and hands it back", async () => {
    const { say, tool, messages } = await chatting();
    const chatId = await say("하나");
    const { unanswered } = await tool("read_chat", { chat: chatId });
    await say("둘", chatId);

    const result = await tool("reply_chat", { chat: chatId, upTo: unanswered[0], text: "하나의 답" });

    expect(result.unanswered).toMatchObject([{ from: "owner", text: "둘" }]);
    expect((await messages(chatId)).map(({ text, status }) => [text, status])).toEqual([
      ["하나", "done"],
      ["둘", "waiting"],
      ["하나의 답", "done"],
    ]);
  });

  it("stands below the last 말 it answers, though progress on an earlier one came first", async () => {
    const { say, tool, messages } = await chatting();
    const chatId = await say("하나");
    const first = await tool("read_chat", { chat: chatId });
    await tool("reply_chat", { chat: chatId, upTo: first.unanswered[0], text: "하는 중", done: false });
    await say("둘", chatId);
    const { unanswered } = await tool("read_chat", { chat: chatId });
    await tool("reply_chat", { chat: chatId, upTo: unanswered[1], text: "둘 다의 답" });

    expect((await messages(chatId)).map(({ text, status }) => [text, status])).toEqual([
      ["하나", "done"],
      ["둘", "done"],
      ["둘 다의 답", "done"],
    ]);
  });

  it("hands back only what came after the 말 it names, while in progress too", async () => {
    const { say, tool } = await chatting();
    const chatId = await say("하나");
    const { unanswered } = await tool("read_chat", { chat: chatId });
    await say("둘", chatId);

    const result = await tool("reply_chat", { chat: chatId, upTo: unanswered[0], text: "하는 중", done: false });
    expect(result.unanswered).toMatchObject([{ text: "둘" }]);
  });

  it("is told from the 소유자's 말 even when the token is named owner", async () => {
    const { t, say, tool } = await chatting();
    await t.run(async (ctx) => {
      for (const token of await ctx.db.query("apiTokens").collect()) {
        await ctx.db.patch(token._id, { name: "owner" });
      }
    });
    const chatId = await say("안녕");
    const { unanswered } = await tool("read_chat", { chat: chatId });
    await tool("reply_chat", { chat: chatId, upTo: unanswered[0], text: "네" });

    expect((await tool("read_chat", { chat: chatId })).messages).toMatchObject([
      { from: "owner" },
      { from: "bot", author: "owner" },
    ]);
  });

  it("is taken once: a second run answering the same 말 is told", async () => {
    const { say, tool, messages } = await chatting();
    const chatId = await say("안녕");
    const { unanswered } = await tool("read_chat", { chat: chatId });
    await tool("reply_chat", { chat: chatId, upTo: unanswered[0], text: "네" });

    await expect(tool("reply_chat", { chat: chatId, upTo: unanswered[0], text: "네" })).rejects.toThrow(
      /answered it already/u,
    );
    expect((await tool("read_chat", { chat: chatId })).unanswered).toEqual([]);
    expect(await messages(chatId)).toHaveLength(2);
  });

  it("clears a failure the call only seemed to have", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    webhook.mockRejectedValue(new Error("timed out"));
    const { asMe, say, tool, calls } = await chatting();
    const chatId = await say("안녕");
    await calls();
    const { unanswered } = await tool("read_chat", { chat: chatId });
    await tool("reply_chat", { chat: chatId, upTo: unanswered[0], text: "읽는 중", done: false });

    const [asked] = (await asMe.query(api.chats.get, { chatId }))!.messages;
    expect(asked).toMatchObject({ status: "waiting" });
    expect(asked).not.toHaveProperty("failure");
  });

  it("is not overwritten by a failure that comes after it began", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { say, tool, calls, messages } = await chatting();
    const chatId = await say("안녕");
    const { unanswered } = await tool("read_chat", { chat: chatId });
    webhook.mockImplementation(async () => {
      await tool("reply_chat", { chat: chatId, upTo: unanswered[0], text: "읽는 중", done: false });
      throw new Error("timed out");
    });
    await calls();

    expect(webhook).toHaveBeenCalledOnce();
    expect((await messages(chatId)).map(({ status }) => status)).toEqual(["waiting", "waiting"]);
  });

  it("is refused in a deleted 대화", async () => {
    const { asMe, say, tool } = await chatting();
    const chatId = await say("안녕");
    const { unanswered } = await tool("read_chat", { chat: chatId });
    await asMe.mutation(api.chats.remove, { chatId });

    await expect(tool("reply_chat", { chat: chatId, upTo: unanswered[0], text: "네" })).rejects.toThrow(/No such chat/u);
  });
});

describe("what the 봇 is doing", () => {
  const reading = async () => {
    const setup = await chatting(["chat", "notes"]);
    const { asMe, say, tool } = setup;
    const chatId = await say("회의록 찾아 줘");
    const at = async (id = chatId) => (await asMe.query(api.chats.get, { chatId: id }))!.chat.activity?.kind;
    const read = () => tool("read_chat", { chat: chatId }) as Promise<{ unanswered: string[] }>;
    return { ...setup, chatId, at, read };
  };

  it("shows from the tools it calls, until it has answered", async () => {
    const { chatId, tool, at, read } = await reading();
    expect(await at()).toBeUndefined();
    const { unanswered } = await read();
    expect(await at()).toBe("thinking");
    await tool("find_notes", { query: "회의" });
    expect(await at()).toBe("finding_notes");
    await tool("create_note", { title: "비밀 회의" });
    expect(await at()).toBe("writing_note");
    await tool("reply_chat", { chat: chatId, upTo: unanswered[0], text: "찾는 중", done: false });
    await tool("find_tasks", {});
    expect(await at()).toBe("finding_tasks");
    await tool("reply_chat", { chat: chatId, upTo: unanswered[0], text: "찾았습니다" });
    expect(await at()).toBeUndefined();
    await tool("find_tasks", {});
    expect(await at()).toBeUndefined();
  });

  it("names no 노트", async () => {
    const { asMe, chatId, tool, read } = await reading();
    await read();
    await tool("create_note", { title: "비밀 회의" });
    const { chat } = (await asMe.query(api.chats.get, { chatId }))!;
    expect(chat.activity).toEqual({ kind: "writing_note", author: "제로", at: expect.any(Number) });
  });

  it("shows on the 대화 it read last", async () => {
    const { say, tool, at, read } = await reading();
    const other = await say("다른 일");
    await read();
    vi.advanceTimersByTime(1000);
    await tool("read_chat", { chat: other });
    vi.advanceTimersByTime(1000);
    await tool("find_tasks", {});
    expect(await at(other)).toBe("finding_tasks");
    expect(await at()).toBe("thinking");
  });

  it("does not take the work of a token that read no 대화 for it, nor what the 봇 does once it fell silent", async () => {
    const { t, asMe, tool, at, read } = await reading();
    await tool("find_tasks", {});
    expect(await at()).toBeUndefined();
    await read();
    const other = newToken();
    await asMe.mutation(api.apiTokens.create, { name: "워커", hash: await hashToken(other), scopes: ["chat"] });
    await t.fetch("/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${other}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "find_tasks", arguments: {} } }),
    });
    expect(await at()).toBe("thinking");
    vi.advanceTimersByTime(3 * 60_000);
    await tool("find_tasks", {});
    expect(await at()).toBe("thinking");
  });

  it("is not shown for a token without the 대화 permission", async () => {
    const { t, say, tool } = await chatting(["notes"]);
    await say("안녕");
    await tool("find_tasks", {});
    const chats = await t.run(async (ctx) => await ctx.db.query("chats").collect());
    expect(chats.map(({ activity }) => activity)).toEqual([undefined]);
  });

  it("proves a call that seemed to fail reached it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { calls, messages, chatId, read } = await reading();
    webhook.mockImplementation(async () => {
      await read();
      throw new Error("timed out");
    });
    await calls();
    expect((await messages(chatId)).map(({ status }) => status)).toEqual(["waiting"]);
  });

  it("takes back a failure that was written before the bot read the chat", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { calls, messages, chatId, read } = await reading();
    webhook.mockRejectedValue(new Error("timed out"));
    await calls();
    expect((await messages(chatId)).map(({ status }) => status)).toEqual(["failed"]);
    await read();
    expect((await messages(chatId)).map(({ status }) => status)).toEqual(["waiting"]);
  });
});

describe("an answer the 소유자 has not seen", () => {
  it("stays unread until seen, and one that came after what was seen too", async () => {
    const { asMe, say, tool } = await chatting();
    const chatId = await say("하나");
    const chat = async () => (await asMe.query(api.chats.list, {}))![0];
    const answer = async (text: string, done: boolean) => {
      vi.advanceTimersByTime(1000);
      const { unanswered } = await tool("read_chat", { chat: chatId });
      await tool("reply_chat", { chat: chatId, upTo: unanswered[0], text, done });
    };
    await answer("하는 중", false);
    expect((await chat()).answeredAt).toBeUndefined();
    await answer("답", true);
    const first = (await chat()).answeredAt!;
    expect(first).toEqual(expect.any(Number));

    await say("둘", chatId);
    await answer("둘째 답", true);
    await asMe.mutation(api.chats.markRead, { chatId, answeredAt: first });
    expect((await chat()).readAt).toBe(first);
    expect((await chat()).answeredAt).toBeGreaterThan(first);
    await asMe.mutation(api.chats.markRead, { chatId, answeredAt: Date.now() + 60_000 });
    expect((await chat()).readAt).toBe((await chat()).answeredAt);
  });

  it("is not another's to mark", async () => {
    const { t, them, tool, say, asMe } = await chatting();
    const chatId = await say("하나");
    const { unanswered } = await tool("read_chat", { chat: chatId });
    await tool("reply_chat", { chat: chatId, upTo: unanswered[0], text: "답" });
    await t.withIdentity(identityOf(them)).mutation(api.chats.markRead, { chatId, answeredAt: Date.now() });
    expect((await asMe.query(api.chats.list, {}))![0].readAt).toBeUndefined();
  });
});

describe("which tokens reach 대화", () => {
  it.each([
    ["made before the permission existed", undefined],
    ["made without it", [] as TokenScope[]],
  ])("not one %s", async (_label, scopes) => {
    const { t, rpc, tool, say, messages } = await chatting(scopes ?? []);
    if (scopes === undefined) {
      await t.run(async (ctx) => {
        for (const token of await ctx.db.query("apiTokens").collect()) {
          await ctx.db.patch(token._id, { scopes: undefined });
        }
      });
    }
    const chatId = await say("비밀");

    const names = (await rpc("tools/list")).tools.map((tool: { name: string }) => tool.name);
    expect(names).toContain("find_tasks");
    expect(names).not.toContain("read_chat");
    expect(names).not.toContain("reply_chat");
    await expect(tool("read_chat", { chat: chatId })).rejects.toThrow(/lacks the "chat" permission/u);
    await expect(tool("reply_chat", { chat: chatId, upTo: "x", text: "네" })).rejects.toThrow(/lacks the "chat" permission/u);
    expect(await messages(chatId)).toHaveLength(1);
  });

  it("not once the 소유자 may no longer chat", async () => {
    const { rpc, tool, say } = await chatting();
    const chatId = await say("안녕");
    expect((await rpc("tools/list")).tools.map((tool: { name: string }) => tool.name)).toContain("read_chat");
    vi.stubEnv("CHAT_ALLOWED_USER_IDS", "");

    await expect(tool("read_chat", { chat: chatId })).rejects.toThrow(/may not chat/u);
    await expect(tool("reply_chat", { chat: chatId, upTo: "x", text: "네" })).rejects.toThrow(/may not chat/u);
  });

  it("not another 소유자's 대화", async () => {
    const { t, them, tool } = await chatting();
    const theirs = await t.withIdentity(identityOf(them)).mutation(api.chats.send, { text: "남의 말" });

    await expect(tool("read_chat", { chat: theirs })).rejects.toThrow(/No such chat/u);
    await expect(tool("reply_chat", { chat: theirs, upTo: "x", text: "네" })).rejects.toThrow(/No such chat/u);
  });

  it("nor through a 말 of another 대화", async () => {
    const { say, tool } = await chatting();
    const one = await say("하나");
    const other = await say("둘");
    const { unanswered } = await tool("read_chat", { chat: other });

    await expect(tool("reply_chat", { chat: one, upTo: unanswered[0], text: "네" })).rejects.toThrow(/upTo names no/u);
  });
});
