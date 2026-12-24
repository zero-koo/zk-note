/** 대화 with the 봇 (ADR-0027). */

import { FakeBot } from "./bot";
import { allowChat, chatInput, chatLink, say } from "./chats";
import { forgetKept, kept, untilKept } from "./device-cache";
import { expect, test } from "./fixtures";
import { expectNoFaults } from "./layout";
import { opacities, shifts, untilLoaded, watchLoading } from "./layout-shift";
import { localStack, setVariables } from "./local-stack";
import { ask } from "./notes";
import { signIn } from "./sign-in";

// One at a time: who may chat is one list for the whole backend.
test.describe.configure({ mode: "default" });

test("허용하지 않은 사용자는 대화를 보지도 쓰지도 못한다", async ({ page, user }) => {
  await setVariables(localStack(), { CHAT_ALLOWED_USER_IDS: "" });
  await signIn(page, user);
  await expect(page.getByRole("link", { name: "프로젝트", exact: true })).toBeVisible();
  await expect(chatLink(page)).toHaveCount(0);
  await page.goto("/chat");
  await expect(page.getByText("이 계정은 대화를 쓸 수 없습니다.")).toBeVisible();
  await expect(chatInput(page)).toHaveCount(0);
});

test("지난 대화는 연결이 없어도 바로 보이고, 읽기만 된다", async ({ page, user, network }) => {
  await signIn(page, user);
  await allowChat(page);
  await chatLink(page).click();
  await say(page, "배포해 줘");
  await expect(page.getByText("봇이 연결되지 않았습니다")).toBeVisible();
  await untilKept(page, "chats:get", "배포해 줘");
  await page.getByRole("main").getByRole("link", { name: "대화" }).click();
  await expect(page.getByRole("link", { name: "배포해 줘" })).toBeVisible();
  await untilKept(page, "chats:list", "배포해 줘");

  await network.cutBackend();
  await page.reload();
  await page.getByRole("link", { name: "배포해 줘" }).click();
  await expect(page.getByRole("listitem", { name: "나" })).toContainText("배포해 줘");
  await expect(chatInput(page)).toBeDisabled();
  await expect(page.getByLabel("배포해 줘 대화 지우기")).toBeDisabled();

  await network.restoreBackend();
  await expect(chatInput(page)).toBeEnabled();
  await say(page, "다시");

  // Cut while the screen is open, it takes nothing either.
  await network.cutBackend();
  await expect(chatInput(page)).toBeDisabled();
});

test("지운 대화는 목록에서도 기기에서도 사라진다", async ({ page, user }) => {
  await signIn(page, user);
  await allowChat(page);
  await chatLink(page).click();
  await say(page, "지울 말");
  await untilKept(page, "chats:get", "지울 말");

  await page.getByLabel("지울 말 대화 지우기").click();
  await page.getByRole("button", { name: "지우기", exact: true }).click();

  await expect(page.getByText("아직 대화가 없습니다.")).toBeVisible();
  await expect.poll(async () => (await kept(page)).join()).not.toContain("지울 말");
});

test("봇을 부르고, 진행을 보다가, 답을 받는다", async ({ page, user, network }) => {
  await signIn(page, user);
  await allowChat(page);
  const bot = await FakeBot.start();
  try {
    await page.goto("/settings");
    await page.getByLabel("토큰 이름").fill("제로");
    await page.getByLabel("내 대화를 읽고 답하게 하기").check();
    await page.getByRole("button", { name: "발급", exact: true }).click();
    bot.token = await page.getByRole("status").locator("code").first().innerText();

    await chatLink(page).click();
    await say(page, "배포해 줘");
    await expect(page.getByText("답을 기다리는 중…")).toBeVisible();
    const chatId = new URL(page.url()).pathname.split("/").at(-1)!;
    await expect.poll(() => bot.calls).toEqual([{ chatId }]);

    // Out of reach, the answer may be there already: it does not claim to be waiting.
    await network.cutBackend();
    await expect(page.getByText("연결되면 답이 왔는지 확인합니다.")).toBeVisible();
    await network.restoreBackend();
    await expect(page.getByText("답을 기다리는 중…")).toBeVisible();

    const { unanswered } = await bot.tool<{ unanswered: string[] }>("read_chat", { chat: chatId });
    const reply = (text: string, done: boolean) => bot.tool("reply_chat", { chat: chatId, upTo: unanswered[0], text, done });
    const answer = page.getByRole("listitem", { name: "제로" });
    await reply("빌드하는 중", false);
    await expect(answer).toContainText("빌드하는 중");
    await expect(page.getByText("쓰는 중…")).toBeVisible();
    await reply("배포했습니다", true);
    await expect(answer).toContainText("배포했습니다");
    await expect(answer).toHaveCount(1);
    await expect(page.getByText("쓰는 중…")).toBeHidden();
  } finally {
    await bot.stop();
  }
});

test("부르지 못하면 까닭을 알리고, 다시 부를 수 있다", async ({ page, user }) => {
  await signIn(page, user);
  await allowChat(page);
  await chatLink(page).click();
  await say(page, "안녕");
  await expect(page.getByText("봇이 연결되지 않았습니다")).toBeVisible();

  const bot = await FakeBot.start();
  try {
    await setVariables(localStack(), { CHAT_BOT_WEBHOOK_SECRET: `whsec_${btoa("not the one it checks with")}` });
    await page.getByRole("button", { name: "다시 부르기" }).click();
    await expect(page.getByText("봇이 부름을 받지 않았습니다")).toBeVisible();
    expect(bot.calls).toEqual([]);

    await bot.connect();
    await page.getByRole("button", { name: "다시 부르기" }).click();
    await expect(page.getByText("답을 기다리는 중…")).toBeVisible();
    await expect.poll(() => bot.calls.length).toBe(1);
  } finally {
    await bot.stop();
  }
});

test.describe("터치 기기", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("대화는 어느 폭에서도 넘치지 않고, 키보드가 올라와도 쓰는 칸이 보인다", async ({ page, user }) => {
    await signIn(page, user);
    await allowChat(page);
    await page.goto("/chat");
    await chatInput(page).fill("배포해 줘. 끝나면 알려 줘. ".repeat(30));
    await page.getByRole("button", { name: "보내기" }).tap();
    await expect(page.getByText("봇이 연결되지 않았습니다")).toBeVisible();
    await expectNoFaults(page, "대화");

    await page.setViewportSize({ width: 476, height: 751 });
    await chatInput(page).tap();
    await page.keyboard.type("그리고");
    await page.setViewportSize({ width: 476, height: 400 });
    await expect(chatInput(page)).toBeFocused();
    await expect(chatInput(page)).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 751, height: 476 });
    await expect(chatInput(page)).toHaveValue("그리고");
    await expect(chatInput(page)).toBeInViewport({ ratio: 1 });

    await page.goto("/chat");
    await expect(page.getByRole("list", { name: "지난 대화" })).toBeVisible();
    await expectNoFaults(page, "지난 대화");
  });
});

test("처음 여는 사이드바와 대화는 자리를 보이다가 튀지 않고 내용이 된다", async ({ page, user, network }) => {
  await signIn(page, user);
  await allowChat(page);
  for (let day = 1; day <= 6; day++) await ask(page, "mutation", "dailyNotes:open", { date: `2026-01-0${day}` });
  // As many as the sidebar keeps room for.
  for (const name of ["이사", "여행", "결제 이전"]) await ask(page, "mutation", "projects:create", { name });
  await chatLink(page).click();
  await say(page, "배포해 줘");
  const chat = new URL(page.url()).pathname;
  await watchLoading(page);
  for (const [path, query] of [
    ["/chat", "chats:list"],
    [chat, "chats:get"],
  ]) {
    await forgetKept(page);
    network.holdAnswersOnceAsked(query);
    await page.goto(path);
    await expect.poll(() => network.isHoldingAnswers).toBe(true);
    await expect.poll(async () => Math.min(...(await opacities(page))), path).toBeGreaterThan(0.4);
    network.releaseAnswers();
    await expect(page.getByRole("main").getByText("배포해 줘").first()).toBeVisible();
    await untilLoaded(page);
    expect.soft(await shifts(page), path).toEqual([]);
  }
});
