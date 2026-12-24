/** Open 태스크 older than more closed ones than a list reads (zk-note#39), with a real backend. */

import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { forgetKept } from "./device-cache";
import { untilLoaded, untilWaitShows } from "./layout-shift";
import { ask } from "./notes";
import { signIn } from "./sign-in";

const box = (page: Page, title: string) => page.getByRole("main").getByRole("checkbox", { name: title, exact: true });

const create = async (page: Page, title: string, status = "todo") =>
  (await ask(page, "mutation", "tasks:create", { title, status })) as string;

async function choose(page: Page, option: string): Promise<void> {
  await page.getByRole("button", { name: /^선행 작업/ }).click();
  await page.getByRole("menuitemradio", { name: option }).click();
}

test("닫힌 태스크가 200개를 넘어도 오래된 열린 태스크가 보이고 세어지고 막는다", async ({ page, user }) => {
  await signIn(page, user);
  await create(page, "오래된 할 일");
  const blockerId = await create(page, "오래된 선행");
  for (let i = 0; i < 210; i += 10) {
    await Promise.all(Array.from({ length: 10 }, (_, j) => create(page, `닫힘 ${i + j}`, "done")));
  }
  const waitingId = await create(page, "기다리는 일");
  await ask(page, "mutation", "tasks:addBlocker", { taskId: waitingId, blockerId });

  await page.goto("/tasks");
  await expect(box(page, "오래된 할 일")).toBeVisible();
  await expect(page.getByText("3개 남음")).toBeVisible();
  await expect(page.getByRole("link", { name: "남은 태스크 3개" })).toBeVisible();
  await expect(page.getByText("최근에 닫은 200개까지만", { exact: false })).toBeVisible();

  await choose(page, "막힘");
  await expect(box(page, "기다리는 일")).toBeVisible();
  await expect(box(page, "오래된 할 일")).toHaveCount(0);
  await choose(page, "시작 가능");
  await expect(box(page, "오래된 할 일")).toBeVisible();
  await expect(box(page, "기다리는 일")).toHaveCount(0);

  await box(page, "오래된 할 일").click();
  await expect(page.getByText("2개 남음")).toBeVisible();
  await page.getByRole("button", { name: "완료", exact: true }).click();
  await page.getByRole("button", { name: "선행 작업: 시작 가능" }).click();
  await page.getByRole("menuitem", { name: "선행 작업 필터 해제" }).click();
  await expect(box(page, "오래된 할 일")).toBeChecked();

  await page.goto(`/tasks/${waitingId}`);
  await page.getByRole("button", { name: "상위 고르기" }).click();
  await expect(page.getByRole("option", { name: "오래된 선행" })).toBeVisible();
  await page.getByPlaceholder("제목이나 #번호로 찾기").fill("없는 제목");
  await expect(page.getByText("오래전에 닫은 태스크는 나오지 않습니다", { exact: false })).toBeVisible();
});

test("열린 태스크가 한도에 이르러도 목록이 불러온 뒤 밀리지 않고, 다 보이지 않는다고 알린다", async ({
  page,
  user,
  network,
}) => {
  await signIn(page, user);
  await page.setViewportSize({ width: 390, height: 844 });
  for (let i = 0; i < 1000; i += 25) {
    await Promise.all(Array.from({ length: 25 }, (_, j) => create(page, `할 일 ${i + j}`)));
  }
  await forgetKept(page);
  network.holdAnswersOnceAsked("tasks:list");
  await page.goto("/tasks");
  await expect.poll(() => network.isHoldingAnswers).toBe(true);
  await untilWaitShows(page);
  const top = async (selector: string) => (await page.locator(selector).first().boundingBox())!.y;
  const before = await top("main [data-loading] [class*='h-[40px]'][class*='rounded-lg']");
  network.releaseAnswers();
  await expect(page.getByText("1,000개까지만 보입니다", { exact: false })).toBeVisible();
  await untilLoaded(page);
  expect(Math.abs((await top("main label:has([aria-label='새 태스크'])")) - before)).toBeLessThan(2);
  await expect(page.getByText("나머지는 보이지 않습니다", { exact: false })).toBeAttached();
});
