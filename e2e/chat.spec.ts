/** 대화 with the 봇 (ADR-0027). */

import { randomUUID } from "node:crypto";
import process from "node:process";
import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { FakeBot } from "./bot.ts";
import { openBrowser, reopenKilled } from "./browser.ts";
import { allowChat, chat, chatButton, chatId, chatInput, openChat, say, toChats, userIdOf } from "./chats.ts";
import { drafts, forgetKept, kept, untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { compose } from "./ime.ts";
import { expectNoFaults } from "./layout.ts";
import { shifts, untilLoaded, untilWaitShows, watchLoading } from "./layout-shift.ts";
import type { Network } from "./network.ts";
import { ask, body, NOTE_MENUS, openNewNote, untilWritable, withTask, write } from "./notes.ts";
import { letPass } from "./pause.ts";
import { pressRising, slowSheet } from "./rising-sheet.ts";
import { chooseLogout, loginButton, logOut, signIn } from "./sign-in.ts";
import { setBackendVariables } from "./variables.ts";

async function issueChatToken(page: Page): Promise<string> {
  await page.goto("/settings");
  await page.getByLabel("토큰 이름").fill("제로");
  await page.getByLabel("내 대화를 읽고 답하게 하기").check();
  await page.getByRole("button", { name: "발급", exact: true }).click();
  return page.getByRole("status").locator("code").first().innerText();
}

test("허용하지 않은 사용자는 대화를 보지도 쓰지도 못한다", async ({ page, user }) => {
  await setBackendVariables({ CHAT_ALLOWED_USER_IDS: "" });
  await signIn(page, user);
  await expect(page.getByRole("link", { name: "프로젝트", exact: true })).toBeVisible();
  await expect(chatButton(page)).toHaveCount(0);
  await page.goto("/chat");
  await expect(page).toHaveURL(/\/notes\//u);
  await expect(page.getByLabel("노트 본문")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+j");
  await expect(chat(page)).toHaveCount(0);
});

test("지난 대화는 연결이 없어도 바로 보이고, 읽기만 된다", async ({ page, user, network }) => {
  await signIn(page, user);
  await allowChat(page);
  await chatButton(page).click();
  await say(page, "배포해 줘");
  await expect(page.getByText("봇이 연결되지 않았습니다")).toBeVisible();
  await untilKept(page, "chats:get", "배포해 줘");
  await toChats(page);
  await untilKept(page, "chats:list", "배포해 줘");

  await network.cutBackend();
  await page.reload();
  await openChat(page, "배포해 줘");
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
  await chatButton(page).click();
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
    bot.token = await issueChatToken(page);

    await chatButton(page).click();
    await say(page, "배포해 줘");
    await expect(page.getByText("답을 기다리는 중…")).toBeVisible();
    const id = await chatId(page);
    await expect.poll(() => bot.calls).toEqual([{ chatId: id }]);

    // Out of reach, the answer may be there already: it does not claim to be waiting.
    await network.cutBackend();
    await expect(page.getByText("연결되면 답이 왔는지 확인합니다.")).toBeVisible();
    await network.restoreBackend();
    await expect(page.getByText("답을 기다리는 중…")).toBeVisible();

    const { unanswered } = await bot.tool<{ unanswered: string[] }>("read_chat", { chat: id });
    const reply = (text: string, done: boolean) => bot.tool("reply_chat", { chat: id, upTo: unanswered[0], text, done });
    const answer = page.getByRole("listitem", { name: "제로" });
    await reply("빌드하는 중", false);
    await expect(answer).toContainText("빌드하는 중");
    await expect(page.getByText("쓰는 중…")).toBeVisible();
    await bot.tool("find_tasks", {});
    await expect(page.getByText("태스크를 찾는 중…")).toBeVisible();
    await reply("**배포했습니다**\n\n| 이름 | 결과 |\n|---|---|\n| 웹 | 성공 |\n\n![x](https://example.com/x.png)", true);
    await expect(answer.locator("strong")).toHaveText("배포했습니다");
    await expect(answer.getByRole("cell", { name: "성공" })).toBeVisible();
    await expect(answer.getByRole("img")).toHaveCount(0);
    await expect(answer).toHaveCount(1);
    await expect(page.getByText("태스크를 찾는 중…")).toBeHidden();
  } finally {
    await bot.stop();
  }
});

test("대화 버튼은 늦게 나타나도 저장 상태를 밀지 않고, 설정을 여닫아도 제자리에 있다", async ({ page, user }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await signIn(page, user);
  const saveState = page.getByRole("banner").getByRole("status");
  await expect(saveState).toHaveText("저장됨");
  const before = await saveState.boundingBox();
  await allowChat(page);
  expect(await saveState.boundingBox()).toEqual(before);
  const place = await chatButton(page).boundingBox();
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "설정", level: 1 })).toBeVisible();
  await expect(chatButton(page)).toBeVisible();
  expect(await chatButton(page).boundingBox()).toEqual(place);
});

test("부르지 못하면 까닭을 알리고, 다시 부를 수 있다", async ({ page, user }) => {
  await signIn(page, user);
  await allowChat(page);
  await chatButton(page).click();
  await say(page, "안녕");
  await expect(page.getByText("봇이 연결되지 않았습니다")).toBeVisible();

  const bot = await FakeBot.start();
  try {
    await setBackendVariables({ CHAT_BOT_WEBHOOK_SECRET: `whsec_${btoa("not the one it checks with")}` });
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
    await page.goto("/calendar");
    await expectNoFaults(page, "대화 버튼");
    await page.goto("/chat");
    await expect(chat(page)).toBeVisible();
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

    await toChats(page);
    await expect(page.getByRole("list", { name: "지난 대화" })).toBeVisible();
    await expectNoFaults(page, "지난 대화");
  });

  test("대화를 열자마자 「보내기」를 눌러도 한 번 보내진다", async ({ page, user, network }) => {
    await signIn(page, user);
    await allowChat(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await slowSheet(page);
    await chatButton(page).tap();
    await chatInput(page).fill("배포해 줘");
    await pressRising(page, page.getByRole("button", { name: "보내기" }));
    await expect(page.getByRole("listitem", { name: "나" })).toHaveText(/배포해 줘/u);
    await expect(chatInput(page)).toHaveValue("");
    await expect(page.getByText("봇이 연결되지 않았습니다")).toBeVisible();
    expect(network.mutations.filter((name) => name === "chats:send")).toHaveLength(1);
  });

  test("발급 폼의 허락 항목은 이름 칸과 떨어진 한 묶음이고, 휴대폰에서도 누르기 좋다", async ({ page, user }) => {
    await signIn(page, user);
    await allowChat(page);
    await page.goto("/settings");
    const group = page.getByRole("group", { name: "허락할 것" });
    await expect(group.getByRole("checkbox")).toHaveCount(2);
    await untilLoaded(page);
    await expectNoFaults(page, "발급 폼");

    const name = (await page.getByLabel("토큰 이름").boundingBox())!;
    const permissions = (await group.boundingBox())!;
    expect(permissions.y - (name.y + name.height)).toBeCloseTo(20, 0);
  });

  test("태블릿에서 노트의 블록 막대가 옆에 연 대화를 덮지 않는다", async ({ page, user }) => {
    await page.setViewportSize({ width: 1194, height: 834 });
    await signIn(page, user);
    await allowChat(page);
    await openNewNote(page);
    await body(page).tap();
    const right = async () => {
      const { x, width } = (await page.locator('[data-slot="touch-bar"]').boundingBox())!;
      return x + width;
    };
    await expect(page.getByRole("toolbar", { name: "블록" })).toBeVisible();
    // Opened with the cursor staying in the 노트.
    await chatButton(page).tap();
    await body(page).tap();
    const panel = (await chat(page).boundingBox())!;
    await expect.poll(right).toBeLessThanOrEqual(panel.x);
    await page.keyboard.type("오늘");
    await page.keyboard.press("Shift+ArrowLeft");
    await expect(page.getByRole("toolbar", { name: "글 모양" })).toBeVisible();
    await expect.poll(right).toBeLessThanOrEqual(panel.x);
  });

  test("휴대폰에서는 아래에서 올라오고, 닫으면 있던 자리로 돌아간다", async ({ page, user }) => {
    await signIn(page, user);
    await allowChat(page);
    await openNewNote(page);
    await write(page, "쓰던 글");
    await page.setViewportSize({ width: 360, height: 740 });
    const url = page.url();
    const sheet = page.getByRole("dialog", { name: "대화" });

    await chatButton(page).tap();
    await expect(sheet).toBeVisible();
    await expect(chatInput(page)).not.toBeFocused();
    await chatInput(page).fill("안녕");
    await page.getByRole("button", { name: "보내기" }).tap();
    await expect(page.getByText("봇이 연결되지 않았습니다")).toBeVisible();

    // A dialog over the sheet leaves it open.
    await sheet.getByLabel("안녕 대화 지우기").tap();
    await page.getByRole("button", { name: "취소" }).tap();
    await expect(sheet).toBeVisible();

    await sheet.getByRole("button", { name: "대화 닫기" }).tap();
    await expect(sheet).toHaveCount(0);
    await expect(page).toHaveURL(url);
    await expect(body(page)).toHaveText("쓰던 글");

    await chatButton(page).tap();
    await expect(sheet.getByRole("listitem", { name: "나" })).toBeInViewport();
    await chatButton(page).tap();
    await expect(sheet).toHaveCount(0);
  });
});

test("처음 여는 사이드바와 대화는 자리를 보이다가 튀지 않고 내용이 된다", async ({ page, user, network }) => {
  await signIn(page, user);
  await allowChat(page);
  for (let day = 1; day <= 6; day++) {
    await ask(page, "mutation", "dailyNotes:open", { date: `2026-01-0${day}` });
  }
  // As many as the sidebar keeps room for.
  for (const name of ["이사", "여행", "결제 이전"]) {
    await ask(page, "mutation", "projects:create", { name });
  }
  await chatButton(page).click();
  await say(page, "배포해 줘");
  const id = await chatId(page);
  await watchLoading(page);
  for (const [at, query] of [
    ["", "chats:list"],
    [id, "chats:get"],
  ]) {
    await page.evaluate((place) => localStorage.setItem("zk-note.chat.at", place), at);
    await forgetKept(page);
    network.holdAnswersOnceAsked(query);
    await page.goto("/notes/trash");
    await expect.poll(() => network.isHoldingAnswers).toBe(true);
    await untilWaitShows(page, query);
    network.releaseAnswers();
    await expect(chat(page).getByText("배포해 줘").first()).toBeVisible();
    await untilLoaded(page);
    expect.soft(await shifts(page), query).toEqual([]);
  }
});

test("화면을 옮기고 닫았다 열어도 대화와 쓰던 말이 남는다", async ({ page, user }) => {
  await signIn(page, user);
  await allowChat(page);
  await chatButton(page).click();
  await expect(chatInput(page)).toBeFocused();
  await say(page, "배포해 줘");
  await chatInput(page).fill("쓰던 말");

  for (const screen of ["태스크", "캘린더", "프로젝트"]) {
    await page.getByRole("link", { name: screen, exact: true }).first().click();
    await expect(page.getByRole("banner")).toContainText(screen);
    await expect(chatInput(page)).toHaveValue("쓰던 말");
  }
  await page.keyboard.press("ControlOrMeta+j");
  await expect(chat(page)).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+j");
  await expect(chatInput(page)).toHaveValue("쓰던 말");

  // Narrowed to a phone it is the sheet, with the same 대화 in it.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("dialog", { name: "대화" })).toBeVisible();
  await expect(chatInput(page)).toHaveValue("쓰던 말");
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.getByRole("complementary", { name: "대화" })).toBeVisible();
  await expect(chatInput(page)).toHaveValue("쓰던 말");

  // The panel, and where it was, outlive the page.
  await chatInput(page).fill("");
  await page.reload();
  await expect(chat(page).getByRole("listitem", { name: "나" })).toContainText("배포해 줘");
});

test("쓰다 만 말은 새로 고치거나 닫았다 열어도 대화마다 남고, 보내거나 로그아웃하면 사라진다", async ({
  context,
  page,
  user,
}) => {
  await signIn(page, user);
  await allowChat(page);
  await chatButton(page).click();
  await chatInput(page).fill("새로 물을 말");
  await page.reload();
  await expect(chatInput(page)).toHaveValue("새로 물을 말");
  await say(page, "배포해 줘");
  await expect(chatInput(page)).toHaveValue("");

  await chatInput(page).fill("이어서 할 말");
  await toChats(page);
  await chatInput(page).fill("다른 말");
  await page.close({ runBeforeUnload: true });
  const again = await context.newPage();
  await again.goto("/");
  await expect(chatInput(again)).toHaveValue("다른 말");
  await openChat(again, "배포해 줘");
  await expect(chatInput(again)).toHaveValue("이어서 할 말");
  await say(again, "이어서 할 말");
  await expect(chatInput(again)).toHaveValue("");
  await again.reload();
  await expect(chat(again).getByRole("listitem", { name: "나" })).toHaveCount(2);
  await expect(chatInput(again)).toHaveValue("");

  await logOut(again);
  expect(await again.evaluate(() => JSON.stringify(localStorage))).not.toContain("다른 말");
});

test("치던 말은 멈추고 1초 뒤에 크롬이 죽어도 남는다", async ({ baseURL, user }, testInfo) => {
  const profile = testInfo.outputPath("profile");
  let own = await openBrowser(profile, baseURL);
  await signIn(own.page, user);
  await allowChat(own.page);
  await chatButton(own.page).click();
  await chatInput(own.page).pressSequentially("치던 말");
  await letPass(own.page, 1000);
  own = await reopenKilled(own, profile, baseURL, user);
  await chatButton(own.page).click();
  await expect(chatInput(own.page)).toHaveValue("치던 말");
  await own.context.close();
});

test("연결 없이 로그아웃하다 꺼져도 다시 켜면 열어 둔 대화와 쓰다 만 말이 기기에 남지 않는다", async ({
  context,
  page,
  user,
  network,
}) => {
  await signIn(page, user);
  await allowChat(page);
  await chatButton(page).click();
  await say(page, "배포해 줘");
  await expect.poll(() => chatId(page)).toBeTruthy();
  await chatInput(page).fill("쓰다 만 말");
  const place = (opened: Page) =>
    opened.evaluate(() => ["zk-note.shell.chat", "zk-note.chat.at"].map((key) => localStorage.getItem(key)));
  const allKept = (opened: Page) => opened.evaluate(() => JSON.stringify(localStorage));

  await network.cutBackend();
  await chooseLogout(page);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("zk-note.signing-out"))).toBeTruthy();
  expect(await place(page)).toEqual(["open", expect.any(String)]);
  expect(await allKept(page)).toContain("쓰다 만 말");
  await page.close();

  const again = await context.newPage();
  await again.goto("/");
  await expect(loginButton(again)).toBeVisible();
  expect(await place(again)).toEqual([null, null]);
  expect(await allKept(again)).not.toContain("쓰다 만 말");
});

/** Ends the page's session on the server alone, as when it runs out. */
async function endSession(page: Page, network: Network): Promise<void> {
  await ask(page, "action", "auth:signOut", {});
  network.expireNextTokens(1);
  await page.reload();
  await expect(loginButton(page)).toBeVisible();
}
const keptPlace = (page: Page) =>
  page.evaluate(() =>
    ["zk-note.shell.chat", "zk-note.chat.at", "zk-note.recent-emoji"].map((key) => localStorage.getItem(key)),
  );

test("세션이 저절로 끝난 뒤 다른 사용자가 로그인하면 앞 사용자의 대화와 최근 이모지가 없고, 쓰다 만 말은 앞 사용자에게 남는다", async ({
  page,
  user,
  network,
}) => {
  await signIn(page, user);
  await allowChat(page);
  await openNewNote(page);
  await write(page, ":불");
  await expect(page.getByRole("listbox", { name: "이모지" }).getByRole("option").first()).toBeVisible();
  await page.keyboard.press("Enter");
  await chatButton(page).click();
  await say(page, "배포해 줘");
  await expect.poll(() => chatId(page)).toBeTruthy();
  await chatInput(page).fill("쓰다 만 말");
  expect(await keptPlace(page)).toEqual(["open", expect.any(String), expect.stringContaining("🔥")]);
  await expect.poll(() => drafts(page)).toEqual([]);

  await endSession(page, network);
  expect(await keptPlace(page)).toEqual([null, null, null]);

  await signIn(page, { id: randomUUID(), name: "다른 사람" });
  await allowChat(page);
  await expect(chat(page)).toHaveCount(0);
  await chatButton(page).click();
  await expect(chatInput(page)).toHaveValue("");
  await endSession(page, network);

  await signIn(page, user);
  await allowChat(page);
  await chatButton(page).click();
  await openChat(page, "배포해 줘");
  await expect(chatInput(page)).toHaveValue("쓰다 만 말");
});

/** The app refreshes its tokens each time it `open`s, in any tab. The answer stores them, though they were dropped meanwhile. */
async function untilRefreshed(page: Page, open: () => Promise<unknown>): Promise<void> {
  const refreshToken = () =>
    page.evaluate(() => Object.entries(localStorage).find(([key]) => key.startsWith("__convexAuthRefreshToken_"))?.[1]);
  const last = await refreshToken();
  await open();
  await expect.poll(refreshToken).not.toBe(last);
}

test("새 대화의 첫 말에 답이 오기 전에 세션이 끝나면 그 대화의 자리가 기기에 남지 않는다", async ({
  context,
  page,
  user,
  network,
}) => {
  await signIn(page, user);
  await allowChat(page);
  await untilRefreshed(page, () => page.goto("/notes/trash"));
  await chatButton(page).click();
  await chatInput(page).fill("배포해 줘");
  const other = await context.newPage();
  await untilRefreshed(page, () => other.goto("/notes/trash"));
  await expect(chatButton(other)).toBeVisible();

  network.holdAnswers();
  await page.bringToFront();
  await chatInput(page).press("Enter");
  await expect.poll(() => network.mutations).toContain("chats:send");
  // Another tab finds the session over, and this one hears of it with no reload.
  await other.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("__convexAuth")) {
        localStorage.removeItem(key);
      }
    }
  });
  await expect(loginButton(page)).toBeVisible();
  await expect.poll(() => keptPlace(page)).toEqual([null, null, null]);

  network.releaseAnswers();
  await letPass(page, 2000);
  expect(await keptPlace(page)).toEqual([null, null, null]);
});

test("로그아웃을 마무리하는 사이에 다른 탭이 대화를 열어도 기기에 남지 않는다", async ({ context, page, user }) => {
  await signIn(page, user);
  await allowChat(page);
  const other = await context.newPage();
  // As a press there would, just before that tab hears of the logout.
  await other.addInitScript(() =>
    globalThis.addEventListener("storage", ({ key, newValue }) => {
      if (key !== "zk-note.signing-out" || newValue !== null) {
        return;
      }
      localStorage.setItem("zk-note.shell.chat", "open");
      sessionStorage.setItem("pressed", "yes");
    }),
  );
  await other.goto("/");
  await expect(chatButton(other)).toBeVisible();
  // That tab reloads by itself. Asked for a value meanwhile, it would have no page to answer from.
  await Promise.all([other.waitForEvent("domcontentloaded"), logOut(page)]);
  expect(await other.evaluate(() => sessionStorage.getItem("pressed"))).toBe("yes");
  await expect(loginButton(other)).toBeVisible();
  await expect.poll(() => keptPlace(other)).toEqual([null, null, null]);
});

test("대화를 열고 닫아도 노트에 쓰던 글과 커서가 그대로다", async ({ page, user }) => {
  await signIn(page, user);
  await allowChat(page);
  await openNewNote(page);
  await write(page, "앞뒤");
  await page.keyboard.press("ArrowLeft");

  await chatButton(page).click();
  await expect(chatInput(page)).toBeFocused();
  await page.keyboard.type("봇에게");
  await expect(body(page)).toHaveText("앞뒤");
  await chatButton(page).click();
  await expect(chat(page)).toHaveCount(0);
  await expect(body(page)).toBeFocused();
  await page.keyboard.type("가운데");
  await expect(body(page)).toHaveText("앞가운데뒤");

  await page.keyboard.press("ControlOrMeta+j");
  await expect(chatInput(page)).toHaveValue("봇에게");
  await page.keyboard.press("ControlOrMeta+j");
  await page.keyboard.type("!");
  await expect(body(page)).toHaveText("앞가운데!뒤");

  // A 대화 of this device is locked until the server answers, and takes the keyboard once it can.
  await chatButton(page).click();
  await chatInput(page).fill("");
  await say(page, "배포해 줘");
  await untilKept(page, "chats:get", "배포해 줘");
  await chatButton(page).click();
  await page.reload();
  await untilWritable(page);
  await body(page).click();
  await page.keyboard.press("ControlOrMeta+j");
  await expect(chatInput(page)).toBeFocused();
});

test("열어 둔 채 노트를 옮겨 쓰면, 대화는 커서를 가져가지 않고 닫을 때 그 노트로 돌려준다", async ({
  page,
  user,
  network,
}) => {
  await signIn(page, user);
  await allowChat(page);
  await chatButton(page).click();
  await openNewNote(page);
  await write(page, "쓰던 글");

  // The new 대화 opens after the 사용자 has gone back to the 노트.
  await chatInput(page).fill("배포해 줘");
  network.holdAnswers();
  await page.keyboard.press("Enter");
  await body(page).click();
  network.releaseAnswers();
  await expect(chat(page).getByRole("listitem", { name: "나" })).toBeVisible();
  await expect(chatInput(page)).toBeEnabled();
  await page.keyboard.type("가운데");
  await expect(body(page)).toHaveText("쓰던 글가운데");

  await chatInput(page).click();
  await page.keyboard.press("ControlOrMeta+j");
  await page.keyboard.type("!");
  await expect(body(page)).toHaveText("쓰던 글가운데!");
});

test("대화는 어떻게 열어도 마지막 말이 보인다", async ({ page, user }) => {
  await signIn(page, user);
  await allowChat(page);
  await chatButton(page).click();
  for (const word of ["하나", "둘", "셋"]) {
    await say(page, `${word} ${"긴 말입니다. ".repeat(120)}`);
  }
  const last = chat(page).getByRole("listitem", { name: "나" }).last();
  const isAtEnd = async (how: string) => {
    await expect(page.getByText("봇이 연결되지 않았습니다"), how).toBeInViewport({ ratio: 1 });
    await expect(last, how).toBeInViewport();
  };
  await isAtEnd("말을 보낸 뒤");

  await toChats(page);
  await chat(page).getByRole("list", { name: "지난 대화" }).getByRole("button").first().click();
  await isAtEnd("목록에서 연 뒤");
  await page.getByRole("link", { name: "태스크", exact: true }).first().click();
  await isAtEnd("화면을 옮긴 뒤");
  await page.goBack();
  await isAtEnd("뒤로 간 뒤");
  await page.goForward();
  await isAtEnd("앞으로 간 뒤");
  await chatButton(page).click();
  await chatButton(page).click();
  await isAtEnd("닫았다 연 뒤");
  await page.reload();
  await isAtEnd("새로 연 뒤");

  // Scrolled back, it stays there as the screen beside it changes.
  await chat(page).getByRole("listitem", { name: "나" }).first().scrollIntoViewIfNeeded();
  await page.getByRole("link", { name: "캘린더", exact: true }).first().click();
  await expect(page.getByRole("banner")).toContainText("캘린더");
  await expect(last).not.toBeInViewport();
});

test("닫혀 있을 때 온 답은 버튼에 표시되고, 열면 그 대화가 보이며 표시가 사라진다", async ({ page, user }) => {
  await signIn(page, user);
  await allowChat(page);
  const bot = await FakeBot.start();
  try {
    bot.token = await issueChatToken(page);
    await chatButton(page).click();
    await say(page, "배포해 줘");
    const id = await chatId(page);
    await toChats(page);
    await chatButton(page).click();

    const { unanswered } = await bot.tool<{ unanswered: string[] }>("read_chat", { chat: id });
    await bot.tool("reply_chat", { chat: id, upTo: unanswered[0], text: "빌드하는 중", done: false });
    await bot.tool("reply_chat", { chat: id, upTo: unanswered[0], text: "배포했습니다", done: true });
    await expect(page.getByRole("button", { name: "대화, 새 답 있음" })).toBeVisible();
    await page.reload();
    await page.getByRole("button", { name: "대화, 새 답 있음" }).click();
    await expect(chat(page).getByText("배포했습니다")).toBeVisible();
    await expect(page.getByRole("button", { name: "대화", exact: true })).toBeVisible();
    await page.reload();
    await expect(chat(page).getByText("배포했습니다")).toBeVisible();
    await expect(page.getByRole("button", { name: "대화, 새 답 있음" })).toHaveCount(0);
  } finally {
    await bot.stop();
  }
});

test("전에 쓰던 대화의 주소는 그 대화를 옆에 연다", async ({ page, user }) => {
  await signIn(page, user);
  await allowChat(page);
  await chatButton(page).click();
  await say(page, "배포해 줘");
  const id = await chatId(page);
  await toChats(page);
  await chatButton(page).click();

  await page.goto(`/chat/${id}`);
  await expect(page).toHaveURL(/\/notes\//u);
  await expect(chat(page).getByRole("listitem", { name: "나" })).toContainText("배포해 줘");

  // The next 사용자 on this device starts without it.
  await logOut(page);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes("chat")))).toEqual([]);
});

test("막 허용된 사용자가 대화의 주소로 열면, 기기에 남은 옛 답 대신 서버의 답을 기다려 연다", async ({
  page,
  user,
  network,
}) => {
  await setBackendVariables({ CHAT_ALLOWED_USER_IDS: "" });
  await signIn(page, user);
  await untilKept(page, "chats:isAllowed", "false");
  await network.cutBackend();
  await setBackendVariables({ CHAT_ALLOWED_USER_IDS: await userIdOf(page) });
  await page.goto("/chat");
  await expect(page.getByRole("link", { name: "태스크", exact: true })).toBeVisible();
  await network.restoreBackend();
  await expect(chatInput(page)).toBeVisible();
});

test("대화의 폭을 끌거나 키보드로 바꾸면 다음에도 그 폭이다", async ({ page, user }) => {
  await signIn(page, user);
  await allowChat(page);
  await chatButton(page).click();
  const width = async () => (await chat(page).boundingBox())!.width;
  const edge = page.getByRole("separator", { name: "대화 폭" });
  expect(await width()).toBe(360);
  const { x, y } = (await edge.boundingBox())!;
  await page.mouse.move(x + 4, y + 300);
  await page.mouse.down();
  await page.mouse.move(x - 96, y + 300, { steps: 4 });
  await page.mouse.up();
  await expect.poll(width).toBe(460);
  await edge.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(width).toBe(444);
  await page.reload();
  await expect.poll(width).toBe(444);

  // The screen beside it keeps its room in a narrower window.
  await page.setViewportSize({ width: 761, height: 700 });
  await expect.poll(async () => (await page.getByRole("main").boundingBox())!.width).toBeGreaterThanOrEqual(270);
  const { x: left, width: wide } = (await chat(page).boundingBox())!;
  expect(left + wide).toBeLessThanOrEqual(761);
});

for (const [name, open] of NOTE_MENUS) {
  test(`${name} 메뉴를 연 채 ⌘J 를 누르면 메뉴가 닫히고 대화 칸에 써진다`, async ({ page, user }) => {
    await signIn(page, user);
    await allowChat(page);
    await openNewNote(page);
    await body(page).click();
    await page.keyboard.type("[ ] 장보기");
    await expect(withTask(body(page))).toHaveCount(1);
    await open(page);
    await expect(page.getByRole("menu")).toBeVisible();
    await page.keyboard.press("ControlOrMeta+j");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(chatInput(page)).toBeFocused();
    await page.keyboard.type("봇에게");
    await expect(chatInput(page)).toHaveValue("봇에게");
    await expect(body(page)).toHaveText("장보기");
  });
}

test("노트 고르기 창을 연 채 ⌘J 를 누르면 창이 닫히고 대화 칸에 써진다", async ({ page, user }) => {
  await signIn(page, user);
  await allowChat(page);
  await openNewNote(page);
  await write(page, "[[회의");
  const list = page.getByRole("listbox", { name: "링크할 노트" });
  await expect(list).toBeVisible();
  await page.keyboard.press("ControlOrMeta+j");
  await expect(list).toHaveCount(0);
  await expect(chatInput(page)).toBeFocused();
  await page.keyboard.type("봇에게");
  await expect(chatInput(page)).toHaveValue("봇에게");
  await page.keyboard.press("ControlOrMeta+j");
  await page.keyboard.type("록");
  await expect(body(page)).toHaveText("[[회의록");
});

test("메뉴를 연 채 ⌘J 로 연 대화를 닫으면 메뉴를 열기 전에 있던 곳으로 돌아간다", async ({ page, user }) => {
  await signIn(page, user);
  await allowChat(page);
  await openNewNote(page);
  await write(page, "[ ] 장보기");
  await expect(withTask(body(page))).toHaveCount(1);
  const more = page.getByRole("button", { name: "노트 메뉴" });
  const throughChat = async () => {
    await expect(page.getByRole("menu")).toBeVisible();
    await page.keyboard.press("ControlOrMeta+j");
    await expect(chatInput(page)).toBeFocused();
    await page.keyboard.press("ControlOrMeta+j");
    await expect(chat(page)).toHaveCount(0);
  };

  await more.click();
  await throughChat();
  await expect(body(page)).toBeFocused();
  await page.keyboard.type(" 목록");
  await expect(body(page)).toHaveText("장보기 목록");

  const title = page.getByLabel("노트 제목");
  await title.click();
  await body(page).getByRole("checkbox").click({ button: "right" });
  await throughChat();
  await expect(title).toBeFocused();

  // Reached with the keyboard, the button is where the 사용자 was.
  await page.keyboard.press("Tab");
  await expect(more).toBeFocused();
  await page.keyboard.press("Enter");
  await throughChat();
  await expect(more).toBeFocused();

  await chatButton(page).focus();
  await page.keyboard.press("Enter");
  await expect(chatInput(page)).toBeFocused();
  await page.keyboard.press("ControlOrMeta+j");
  await expect(chatButton(page)).toBeFocused();
});

test("한글을 조합하는 중에 ⌘J 를 한 번 누르면 대화가 열린 채로 있고 글자가 남는다", async ({ page, user }) => {
  await signIn(page, user);
  await allowChat(page);
  await openNewNote(page);
  await write(page, "장보");
  const ime = await page.context().newCDPSession(page);
  await compose(ime, "기");
  const at = Date.now() / 1000;
  const press = {
    type: "rawKeyDown",
    code: "KeyJ",
    modifiers: process.platform === "darwin" ? 4 : 2,
    timestamp: at,
  } as const;
  await ime.send("Input.dispatchKeyEvent", { ...press, key: "Process", windowsVirtualKeyCode: 229 });
  // Chrome on macOS sends the same press again once the syllable is in.
  await ime.send("Input.dispatchKeyEvent", { ...press, key: "ㅓ", windowsVirtualKeyCode: 74 });
  await expect(chatInput(page)).toBeFocused();
  await letPass(page, 300);
  await expect(chatInput(page)).toBeFocused();
  await expect(body(page)).toHaveText("장보기");
  await ime.send("Input.dispatchKeyEvent", { ...press, timestamp: at + 1, key: "ㅓ", windowsVirtualKeyCode: 74 });
  await expect(chat(page)).toHaveCount(0);
  await expect(body(page)).toBeFocused();
});

test("고르는 창을 마우스로 열고 ⌘J 로 연 대화를 닫으면 쓰던 곳으로 돌아간다", async ({ page, user }) => {
  await signIn(page, user);
  await allowChat(page);
  await page.goto(`/tasks/${await ask(page, "mutation", "tasks:create", { title: "장보기" })}`);
  const detail = page.getByLabel("장보기 상세");
  await untilWritable(page, detail);
  await detail.click();
  for (const [button, letter] of [
    ["프로젝트 바꾸기", "우"],
    ["상위 고르기", "유"],
    ["선행 작업 추가", "빵"],
  ]) {
    await page.getByRole("button", { name: button }).click();
    await expect(page.locator("[data-slot=popover-content]").getByRole("combobox")).toBeFocused();
    await page.keyboard.press("ControlOrMeta+j");
    await expect(page.locator("[data-slot=popover-content]")).toHaveCount(0);
    await expect(chatInput(page)).toBeFocused();
    await page.keyboard.press("ControlOrMeta+j");
    await expect(chat(page)).toHaveCount(0);
    await expect(detail, button).toBeFocused();
    await page.keyboard.type(letter);
  }
  await expect(detail).toHaveText("우유빵");
});
