/// <reference types="vite/client" />
/**
 * Calling the 봇 and being answered (ADR-0028), driven as each side does it:
 * the 소유자 through the app's functions, the 봇 through its webhook and POST /mcp.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { decodeSecret, sign } from "./botWebhook";
import { identityOf, twoOwners } from "./fixtures.test";
import { hashToken, newToken, type TokenScope } from "./tokenHash";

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
    if (result.isError) throw new Error(result.content[0].text);
    return result.structuredContent;
  };
  const say = async (text: string, chatId?: Id<"chats">) => {
    vi.advanceTimersByTime(1_000);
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
      for (const token of await ctx.db.query("apiTokens").collect()) await ctx.db.patch(token._id, { name: "owner" });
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
      /answered it already/,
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

    await expect(tool("reply_chat", { chat: chatId, upTo: unanswered[0], text: "네" })).rejects.toThrow(/No such chat/);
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
        for (const token of await ctx.db.query("apiTokens").collect()) await ctx.db.patch(token._id, { scopes: undefined });
      });
    }
    const chatId = await say("비밀");

    const names = (await rpc("tools/list")).tools.map((tool: { name: string }) => tool.name);
    expect(names).toContain("find_tasks");
    expect(names).not.toContain("read_chat");
    expect(names).not.toContain("reply_chat");
    await expect(tool("read_chat", { chat: chatId })).rejects.toThrow(/lacks the "chat" permission/);
    await expect(tool("reply_chat", { chat: chatId, upTo: "x", text: "네" })).rejects.toThrow(/lacks the "chat" permission/);
    expect(await messages(chatId)).toHaveLength(1);
  });

  it("not once the 소유자 may no longer chat", async () => {
    const { rpc, tool, say } = await chatting();
    const chatId = await say("안녕");
    expect((await rpc("tools/list")).tools.map((tool: { name: string }) => tool.name)).toContain("read_chat");
    vi.stubEnv("CHAT_ALLOWED_USER_IDS", "");

    await expect(tool("read_chat", { chat: chatId })).rejects.toThrow(/may not chat/);
    await expect(tool("reply_chat", { chat: chatId, upTo: "x", text: "네" })).rejects.toThrow(/may not chat/);
  });

  it("not another 소유자's 대화", async () => {
    const { t, them, tool } = await chatting();
    const theirs = await t.withIdentity(identityOf(them)).mutation(api.chats.send, { text: "남의 말" });

    await expect(tool("read_chat", { chat: theirs })).rejects.toThrow(/No such chat/);
    await expect(tool("reply_chat", { chat: theirs, upTo: "x", text: "네" })).rejects.toThrow(/No such chat/);
  });

  it("nor through a 말 of another 대화", async () => {
    const { say, tool } = await chatting();
    const one = await say("하나");
    const other = await say("둘");
    const { unanswered } = await tool("read_chat", { chat: other });

    await expect(tool("reply_chat", { chat: one, upTo: unanswered[0], text: "네" })).rejects.toThrow(/upTo names no/);
  });
});
