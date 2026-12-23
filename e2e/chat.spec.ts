/** 대화 with the 봇 (ADR-0027). */

import { allowChat, chatInput, chatLink, say } from "./chats";
import { kept, untilKept } from "./device-cache";
import { expect, test } from "./fixtures";
import { localStack, setVariables } from "./local-stack";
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
