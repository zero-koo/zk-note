/// <reference types="vite/client" />
/**
 * 대화 with the 봇 (ADR-0027): who may have any, what the app reads back,
 * and what deleting one leaves.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api.js";
import { identityOf, twoOwners } from "./fixtures.test.ts";
import { CHAT_MESSAGE_LIMIT, CHAT_TEXT_MAX } from "./limits.ts";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

/** Two 소유자 who may both chat, so what refuses one the other's 대화 is ownership. */
async function chatters() {
  const setup = await twoOwners();
  vi.stubEnv("CHAT_ALLOWED_USER_IDS", `${setup.me}, ${setup.them}`);
  return { ...setup, asThem: setup.t.withIdentity(identityOf(setup.them)) };
}

describe("who may chat", () => {
  it.each([
    ["the list is not set", undefined],
    ["the list is empty", ""],
    ["the list holds only blanks", " , "],
    ["only someone else is on it", "someone-else"],
  ])("nobody when %s", async (_label, allowed) => {
    const { asMe, me } = await twoOwners();
    vi.stubEnv("CHAT_ALLOWED_USER_IDS", me);
    const chatId = await asMe.mutation(api.chats.send, { text: "안녕" });
    vi.stubEnv("CHAT_ALLOWED_USER_IDS", allowed);

    expect(await asMe.query(api.chats.isAllowed, {})).toBe(false);
    expect(await asMe.query(api.chats.list, {})).toBeNull();
    expect(await asMe.query(api.chats.get, { chatId })).toBeNull();
    await expect(asMe.mutation(api.chats.send, { text: "안녕" })).rejects.toThrow(/may not chat/u);
    await expect(asMe.mutation(api.chats.send, { chatId, text: "안녕" })).rejects.toThrow(/may not chat/u);
    await expect(asMe.mutation(api.chats.callAgain, { chatId })).rejects.toThrow(/may not chat/u);
    await expect(asMe.mutation(api.chats.remove, { chatId })).rejects.toThrow(/may not chat/u);
    await expect(asMe.mutation(api.chats.markRead, { chatId, answeredAt: 1 })).rejects.toThrow(/may not chat/u);
  });

  it("a 사용자 on the list, and not one left off it", async () => {
    const { t, asMe, me, them } = await twoOwners();
    vi.stubEnv("CHAT_ALLOWED_USER_IDS", `other, ${me}`);

    expect(await asMe.query(api.chats.isAllowed, {})).toBe(true);
    expect(await t.withIdentity(identityOf(them)).query(api.chats.isAllowed, {})).toBe(false);
  });
});

describe("a 대화", () => {
  it("opens with the first 말, named by its first line", async () => {
    const { asMe } = await chatters();

    const chatId = await asMe.mutation(api.chats.send, { text: "  배포해 줘\n끝나면 알려 줘 " });

    expect((await asMe.query(api.chats.list, {}))!.map((chat) => chat.title)).toEqual(["배포해 줘"]);
    const page = (await asMe.query(api.chats.get, { chatId }))!;
    expect(page.messages.map((message) => message.text)).toEqual(["배포해 줘\n끝나면 알려 줘"]);
    expect(page.hasEarlier).toBe(false);
  });

  it("keeps a long first line's name short without splitting a letter", async () => {
    const { asMe } = await chatters();
    await asMe.mutation(api.chats.send, { text: "👍".repeat(100) });

    expect((await asMe.query(api.chats.list, {}))![0].title).toBe(`${"👍".repeat(60)}…`);
  });

  it.each([
    ["nothing is set", "", ""],
    ["there is no secret to sign with", "https://bot.test/hooks/wh_1", ""],
    ["the secret is not base64", "https://bot.test/hooks/wh_1", "whsec_!!"],
    ["the address is not one", "bot", "whsec_c2VjcmV0"],
  ])("says no 봇 is connected when %s, and calls nobody", async (_label, url, secret) => {
    const { t, asMe } = await chatters();
    vi.stubEnv("CHAT_BOT_WEBHOOK_URL", url);
    vi.stubEnv("CHAT_BOT_WEBHOOK_SECRET", secret);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const chatId = await asMe.mutation(api.chats.send, { text: "안녕" });

    expect((await asMe.query(api.chats.get, { chatId }))!.messages[0]).toMatchObject({
      from: "owner",
      status: "failed",
      failure: "not_connected",
    });
    expect(await t.run(async (ctx) => await ctx.db.system.query("_scheduled_functions").collect())).toEqual([]);
  });

  it("is listed first once something is said in it", async () => {
    vi.useFakeTimers();
    const { asMe } = await chatters();
    const first = await asMe.mutation(api.chats.send, { text: "첫째" });
    vi.advanceTimersByTime(1000);
    await asMe.mutation(api.chats.send, { text: "둘째" });
    vi.advanceTimersByTime(1000);
    await asMe.mutation(api.chats.send, { chatId: first, text: "더" });

    expect((await asMe.query(api.chats.list, {}))!.map((chat) => chat.title)).toEqual(["첫째", "둘째"]);
  });

  it("shows the newest 말 and says there are earlier ones", async () => {
    const { t, asMe, me } = await chatters();
    const chatId = await asMe.mutation(api.chats.send, { text: "0" });
    await t.run(async (ctx) => {
      for (let i = 1; i <= CHAT_MESSAGE_LIMIT; i++) {
        await ctx.db.insert("chatMessages", { userId: me, chatId, from: "owner", text: `${i}`, status: "done", calledAt: 0 });
      }
    });

    const page = (await asMe.query(api.chats.get, { chatId }))!;

    expect(page.hasEarlier).toBe(true);
    expect(page.messages.length).toBe(CHAT_MESSAGE_LIMIT);
    expect(page.messages.at(-1)!.text).toBe(`${CHAT_MESSAGE_LIMIT}`);
  });

  it.each([
    ["empty", " \n "],
    ["too long", "가".repeat(CHAT_TEXT_MAX + 1)],
  ])("refuses a 말 that is %s, making no 대화", async (_label, text) => {
    const { asMe } = await chatters();

    await expect(asMe.mutation(api.chats.send, { text })).rejects.toThrow(/Message is/u);
    expect(await asMe.query(api.chats.list, {})).toEqual([]);
  });

  it("is deleted with everything said in it, and no other 대화", async () => {
    vi.useFakeTimers();
    const { t, asMe, me } = await chatters();
    const chatId = await asMe.mutation(api.chats.send, { text: "지울 것" });
    await asMe.mutation(api.chats.send, { text: "남길 것" });
    await t.run(async (ctx) => {
      for (let i = 0; i < 250; i++) {
        await ctx.db.insert("chatMessages", { userId: me, chatId, from: "owner", text: "말", status: "done", calledAt: 0 });
      }
    });

    await asMe.mutation(api.chats.remove, { chatId });
    expect(await asMe.query(api.chats.get, { chatId })).toBeNull();
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const left = await t.run(async (ctx) => await ctx.db.query("chatMessages").collect());
    expect(left.map((message) => message.text)).toEqual(["남길 것"]);
  });
});

it("another 소유자's 대화 cannot be read, added to or deleted", async () => {
  const { asMe, asThem } = await chatters();
  const chatId = await asThem.mutation(api.chats.send, { text: "비밀" });

  expect(await asMe.query(api.chats.list, {})).toEqual([]);
  expect(await asMe.query(api.chats.get, { chatId })).toBeNull();
  await expect(asMe.mutation(api.chats.send, { chatId, text: "끼어들기" })).rejects.toThrow(/not found or not owned/iu);
  await expect(asMe.mutation(api.chats.callAgain, { chatId })).rejects.toThrow(/not found or not owned/iu);
  await expect(asMe.mutation(api.chats.remove, { chatId })).rejects.toThrow(/not found or not owned/iu);
  expect((await asThem.query(api.chats.get, { chatId }))!.messages).toHaveLength(1);
});
