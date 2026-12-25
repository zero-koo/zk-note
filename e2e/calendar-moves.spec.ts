/** Moving a 태스크 of the 캘린더 to another day, and seeing it by the week (zk-note#168). */

import { expect, type Locator, type Page } from "@playwright/test";
import { drafts } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { expectNoFaults } from "./layout.ts";
import { ask } from "./notes.ts";
import { letPass } from "./pause.ts";
import { signIn } from "./sign-in.ts";

const MONTH = "/calendar?d=2031-05-14";
const DAILY = { rule: { every: "day" }, timeZone: "Asia/Seoul" };

interface Task {
  title: string;
  status: string;
  dueDate?: string;
  repeat?: object;
}
const tasks = async (page: Page) => (await ask(page, "query", "tasks:list", {})) as Task[];
const dueOf = async (page: Page, title: string) =>
  (await tasks(page)).filter((task) => task.title === title).map(({ dueDate }) => dueDate);
const allSent = (page: Page) => expect.poll(() => drafts(page)).toEqual([]);

const cell = (page: Page, date: string) => page.locator(`[data-date="${date}"]`);
const line = (page: Page, date: string, title: string) => cell(page, date).getByText(title, { exact: true });
const row = (page: Page, title: string) =>
  page.getByRole("list", { name: "이날이 기한인 태스크" }).getByText(title, { exact: true });
const undo = (page: Page) => page.getByRole("button", { name: "되돌리기" });
const moveButton = (page: Page, title: string) => page.getByRole("button", { name: `${title} 다른 날로 옮기기` });

const middle = async (of: Locator) => {
  const { x, y, width, height } = (await of.boundingBox())!;
  return { x: x + width / 2, y: y + height / 2 };
};

async function begin(page: Page, more: Record<string, string>[] = []): Promise<void> {
  await allSent(page);
  const taskId = await ask(page, "mutation", "tasks:create", { title: "보고", dueDate: "2031-05-14" });
  await ask(page, "mutation", "tasks:setRepeat", { taskId, repeat: DAILY });
  for (const task of more) {
    await ask(page, "mutation", "tasks:create", task);
  }
  await page.goto(MONTH);
  await expect(
    page
      .getByLabel(/^새 태스크 · /u)
      .or(cell(page, "2031-05-14"))
      .first(),
  ).toBeVisible();
}

/** Presses `from` and brings the mouse over `to`, without letting go. */
async function dragOver(page: Page, from: Locator, to: Locator): Promise<void> {
  const [start, end] = [await middle(from), await middle(to)];
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 5 });
}

test.describe("마우스와 키보드", () => {
  test.use({ viewport: { width: 1400, height: 900 } });
  // `network` first: it must be there before the browser opens the app.
  test.beforeEach(({ network: _, page, user }) => signIn(page, user));

  test("칸의 태스크를 다른 날로 끌면 이번 것의 기한만 바뀌고, ⌘Z 로 되돌린다", async ({ page }) => {
    await begin(page);
    await expect(moveButton(page, "보고")).toBeEnabled();
    await dragOver(page, line(page, "2031-05-14", "보고"), cell(page, "2031-05-20"));
    await page.mouse.up();
    await expect(line(page, "2031-05-20", "보고")).toBeVisible();
    await expect(line(page, "2031-05-14", "보고")).toHaveCount(0);
    await expect(page.getByText("기한을 5.20 화요일로 옮겼습니다.")).toBeVisible();
    // Letting go was no press on a day.
    await expect(page).toHaveURL(/d=2031-05-14$/u);
    await allSent(page);
    expect(await tasks(page)).toMatchObject([{ status: "todo", dueDate: "2031-05-20", repeat: DAILY }]);

    await expect(undo(page)).toBeFocused();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(line(page, "2031-05-14", "보고")).toBeVisible();
    await allSent(page);
    expect(await tasks(page)).toMatchObject([{ status: "todo", dueDate: "2031-05-14", repeat: DAILY }]);
  });

  test("선택한 날의 목록에서도 끌고, Esc 와 제 날에 놓기는 그대로 둔다", async ({ page }) => {
    await begin(page);
    await expect(moveButton(page, "보고")).toBeEnabled();
    await dragOver(page, row(page, "보고"), cell(page, "2031-05-21"));
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await dragOver(page, line(page, "2031-05-14", "보고"), cell(page, "2031-05-15"));
    const own = await middle(cell(page, "2031-05-14"));
    await page.mouse.move(own.x, own.y);
    await page.mouse.up();
    await expect(undo(page)).toHaveCount(0);
    expect(await drafts(page)).toEqual([]);

    await dragOver(page, row(page, "보고"), cell(page, "2031-05-21"));
    await page.mouse.up();
    await expect(line(page, "2031-05-21", "보고")).toBeVisible();
    await allSent(page);
    expect(await dueOf(page, "보고")).toEqual(["2031-05-21"]);
  });

  test("다른 달로 넘긴 뒤에도 되돌린다", async ({ page }) => {
    await begin(page);
    await expect(moveButton(page, "보고")).toBeEnabled();
    await dragOver(page, line(page, "2031-05-14", "보고"), cell(page, "2031-05-20"));
    await page.mouse.up();
    await allSent(page);
    await page.getByRole("button", { name: "다음 달" }).click();
    await page.getByRole("button", { name: "다음 달" }).click();
    await expect(page.getByRole("heading", { name: "2031년 7월" })).toBeVisible();
    await undo(page).click();
    await allSent(page);
    expect(await dueOf(page, "보고")).toEqual(["2031-05-14"]);
    await expect(page.getByRole("button", { name: /^확인할 것/u })).toHaveCount(0);
  });

  test("주간에서는 닫힌 것까지 보이고 끌리며, 다시 열어도 주간이다", async ({ page }) => {
    await begin(page, [{ title: "끝낸 일", dueDate: "2031-05-13", status: "done" }]);
    await page.getByRole("button", { name: "주간" }).click();
    await expect(page.getByRole("heading", { name: "2031년 5월 11일 – 17일" })).toBeVisible();
    await expect(page.locator("[data-date]")).toHaveCount(7);
    await expect(moveButton(page, "보고")).toBeEnabled();
    await dragOver(page, line(page, "2031-05-13", "끝낸 일"), cell(page, "2031-05-16"));
    await page.mouse.up();
    await expect(line(page, "2031-05-16", "끝낸 일")).toBeVisible();
    await allSent(page);
    expect((await tasks(page)).find(({ title }) => title === "끝낸 일")).toMatchObject({
      status: "done",
      dueDate: "2031-05-16",
    });

    await page.goto("/calendar");
    await expect(page.locator("[data-date]")).toHaveCount(7);
    await page.getByRole("button", { name: "월간" }).click();
    await page.reload();
    await expect(page.locator("[data-date]")).toHaveCount(42);
  });

  test("끊긴 채 끌어도 바로 보이고, 이어지면 저장된다", async ({ page, network }) => {
    await begin(page);
    await expect(moveButton(page, "보고")).toBeEnabled();
    await network.cutBackend();
    await dragOver(page, line(page, "2031-05-14", "보고"), cell(page, "2031-05-20"));
    await page.mouse.up();
    await expect(line(page, "2031-05-20", "보고")).toBeVisible();
    await network.restoreBackend();
    await allSent(page);
    expect(await dueOf(page, "보고")).toEqual(["2031-05-20"]);
  });

  test("우측 패널이 접혀 있어도 키보드만으로 옮기고 되돌린다", async ({ page }) => {
    await begin(page);
    await page.getByRole("button", { name: "우측 패널" }).click();
    await cell(page, "2031-05-14").focus();
    await page.keyboard.press("ArrowLeft");
    await expect(cell(page, "2031-05-13")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(cell(page, "2031-05-14")).toBeFocused();
    await page.keyboard.press("Space");
    await expect(moveButton(page, "보고")).toBeEnabled();
    await expect(page.getByRole("dialog", { name: "선택한 날" })).toContainText("보고");
    await expect
      .poll(async () => {
        await page.keyboard.press("Tab");
        return await moveButton(page, "보고").evaluate((button) => button === document.activeElement);
      })
      .toBe(true);
    await page.keyboard.press("Enter");
    await expect(page.getByLabel("옮길 날")).toBeFocused();
    // The first part of the date is the month.
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    await expect(page.getByText("기한을 6.14 토요일로 옮겼습니다.")).toBeVisible();
    await expect(undo(page)).toBeFocused();
    await allSent(page);
    expect(await dueOf(page, "보고")).toEqual(["2031-06-14"]);
    await page.keyboard.press("Enter");
    await allSent(page);
    await expect.poll(() => dueOf(page, "보고")).toEqual(["2031-05-14"]);
  });
});

test.describe("터치", () => {
  test.use({ hasTouch: true, isMobile: true });
  test.beforeEach(async ({ network: _, page, user }) => {
    await signIn(page, user);
    await page.setViewportSize({ width: 390, height: 844 });
  });

  /** A finger on the screen, as the browser hears of one: it scrolls unless the page keeps it from that. */
  async function finger(page: Page, on: Locator) {
    const client = await page.context().newCDPSession(page);
    let at = await middle(on);
    const send = (type: string, touchPoints: { x: number; y: number }[]) =>
      client.send("Input.dispatchTouchEvent", { type: type as "touchStart", touchPoints });
    await send("touchStart", [at]);
    return {
      moveTo: async (to: { x: number; y: number }) => {
        const from = at;
        for (let step = 1; step <= 8; step += 1) {
          at = { x: from.x + ((to.x - from.x) * step) / 8, y: from.y + ((to.y - from.y) * step) / 8 };
          await send("touchMove", [at]);
        }
      },
      lift: () => send("touchEnd", []),
    };
  }
  const scrolled = (page: Page) =>
    page.locator('[data-scroll-restoration-id="screen"]').evaluate((screen) => screen.scrollTop);
  const untilSheetIsUp = (page: Page) =>
    page.locator("[data-slot=drawer-content]").evaluate(async (sheet) => {
      await new Promise(requestAnimationFrame);
      await Promise.all(sheet.getAnimations().map(({ finished }) => finished));
    });
  /** The copy that follows the finger. */
  const held = (page: Page) => page.locator("body > .shadow-popover[inert]");

  test("월간에서 그날의 시트에 있는 태스크를 길게 눌러 끌고, 되돌린다", async ({ page }) => {
    await begin(page);
    await cell(page, "2031-05-14").tap();
    await expect(moveButton(page, "보고")).toBeEnabled();
    await untilSheetIsUp(page);
    const touch = await finger(page, row(page, "보고"));
    await expect(held(page)).toBeVisible();
    await touch.moveTo(await middle(cell(page, "2031-05-28")));
    await touch.lift();
    await expect(page.getByText("기한을 5.28 수요일로 옮겼습니다.")).toBeVisible();
    await expect(page.getByRole("dialog", { name: "선택한 날" })).toHaveCount(0);
    await allSent(page);
    expect(await dueOf(page, "보고")).toEqual(["2031-05-28"]);
    expect(await scrolled(page)).toBe(0);
    await undo(page).tap();
    await allSent(page);
    await expect.poll(() => dueOf(page, "보고")).toEqual(["2031-05-14"]);
  });

  test("시트에서 길게 눌렀다 제자리에 놓으면, 뒤에 날이 있어도 그대로다", async ({ page }) => {
    const many = Array.from({ length: 14 }, (_, i) => ({ title: `할 일 ${i + 1}`, dueDate: "2031-05-15" }));
    await begin(page, many);
    await page.getByRole("button", { name: "주간" }).tap();
    await cell(page, "2031-05-14").tap();
    await expect(moveButton(page, "보고")).toBeEnabled();
    await untilSheetIsUp(page);
    const at = await middle(row(page, "보고"));
    const touch = await finger(page, row(page, "보고"));
    await expect(held(page)).toBeVisible();
    await touch.moveTo({ x: at.x + 2, y: at.y + 2 });
    const behind = await page.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.closest("[data-date]")?.getAttribute("data-date"),
      at,
    );
    expect(behind).toBe("2031-05-15");
    await touch.lift();
    await expect(held(page)).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: "선택한 날" })).toBeVisible();
    expect(await drafts(page)).toEqual([]);
  });

  test("주간에서 길게 누르면 끌리고, 그냥 넘기면 화면이 넘어간다", async ({ page }) => {
    const many = Array.from({ length: 14 }, (_, i) => ({ title: `할 일 ${i + 1}`, dueDate: "2031-05-13" }));
    await begin(page, many);
    await page.getByRole("button", { name: "주간" }).tap();
    await expect(line(page, "2031-05-13", "할 일 14")).toBeVisible();
    const from = line(page, "2031-05-13", "할 일 10");

    const { x, y } = await middle(from);
    const swipe = await finger(page, from);
    await swipe.moveTo({ x, y: y - 250 });
    await swipe.lift();
    await expect.poll(() => scrolled(page)).toBeGreaterThan(100);
    await letPass(page, 600);
    await expect(held(page)).toHaveCount(0);
    expect(await drafts(page)).toEqual([]);

    const before = await scrolled(page);
    const touch = await finger(page, from);
    await expect(held(page)).toBeVisible();
    await touch.moveTo(await middle(cell(page, "2031-05-15")));
    expect(await scrolled(page)).toBe(before);
    await touch.lift();
    await expect(line(page, "2031-05-15", "할 일 10")).toBeVisible();
    await allSent(page);
    expect(await dueOf(page, "할 일 10")).toEqual(["2031-05-15"]);
    // Letting go opened no day.
    await expect(page.getByRole("dialog", { name: "선택한 날" })).toHaveCount(0);
  });

  test("주간과 옮긴 뒤의 알림이 어느 폭에서도 넘치지 않고, 누를 것이 44px 이상이다", async ({ page }) => {
    await begin(page, [{ title: "아주 긴 제목이 두 줄을 넘으면 말줄임이 된다 ".repeat(4).trim(), dueDate: "2031-05-15" }]);
    await page.getByRole("button", { name: "주간" }).tap();
    await cell(page, "2031-05-14").tap();
    await moveButton(page, "보고").tap();
    await page.getByLabel("옮길 날").fill("2031-05-16");
    await page.getByRole("button", { name: "옮기기", exact: true }).tap();
    await expect(undo(page)).toBeVisible();
    await expect(page.getByRole("dialog", { name: "선택한 날" })).toHaveCount(0);
    await page.getByRole("button", { name: "알림 닫기" }).tap();
    await expectNoFaults(page, "주간");
  });
});
