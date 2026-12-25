/** The 구글 일정 beside the 태스크 (ADR-0049), with a Google of our own. */

import { expect, type Locator, type Page } from "@playwright/test";
import { Desktop, LOOPBACK_PORT } from "./desktop.ts";
import { kept, untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { connectGoogle, FakeGoogle, isShown, section, showCalendar } from "./google.ts";
import { GOOGLE_CLIENT } from "./google-answers.ts";
import { expectNoFaults } from "./layout.ts";
import { ask } from "./notes.ts";
import { letPass } from "./pause.ts";
import { asksToLeave } from "./screen.ts";
import { accountRow, loginButton, logOut, signIn } from "./sign-in.ts";

test.use({ timezoneId: "Asia/Seoul" });

const MONTH = "/calendar?d=2031-05-14";
const cell = (page: Page, day: string) => page.getByRole("button", { name: new RegExp(`^${day} `, "u") });
const details = (page: Page) => page.getByRole("list", { name: "구글 일정" });

const CALENDARS = () => [
  {
    id: "me@example.com",
    summary: "내 일정",
    primary: true,
    selected: true,
    events: [
      {
        summary: "치과",
        start: { dateTime: "2031-05-14T10:00:00+09:00" },
        end: { dateTime: "2031-05-14T11:00:00+09:00" },
        htmlLink: "https://www.google.com/calendar/event?eid=1",
      },
      { summary: "제주 여행", start: { date: "2031-05-20" }, end: { date: "2031-05-23" } },
      { summary: "분리수거", start: { date: "2031-05-05" }, end: { date: "2031-05-06" }, weeks: 3 },
    ],
  },
  {
    id: "team@group.example",
    summary: "팀",
    events: [{ summary: "회고", start: { date: "2031-05-14" }, end: { date: "2031-05-15" } }],
  },
];

test("설정이 없는 서버에서는 아직 쓸 수 없다고 보이고, 캘린더는 그대로다", async ({ page, user }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await signIn(page, user);
  await page.goto("/settings");
  await expect(section(page)).toContainText("아직 쓸 수 없습니다");
  await expect(section(page).getByRole("button")).toHaveCount(0);

  await page.goto(MONTH);
  await expect(cell(page, "5월 14일")).toBeVisible();
  await expect(page.getByText(/구글/u)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test.describe("설정이 있는 서버에서", () => {
  let google: FakeGoogle;
  test.beforeEach(async () => {
    google = await FakeGoogle.start();
    google.calendars = CALENDARS();
  });
  test.afterEach(() => google.stop());

  test("연결하고, 캘린더를 고르고, 태스크와 함께 보고, 끊는다", async ({ page, user, browser }) => {
    await signIn(page, user);
    await ask(page, "mutation", "tasks:create", { title: "계약서 검토", dueDate: "2031-05-14" });
    await connectGoogle(page);
    await expect(page).toHaveURL(/\/settings#google-calendar$/u);
    await expect(accountRow(page)).toContainText(user.name);
    const mine = section(page).getByRole("checkbox", { name: "내 일정" });
    const team = section(page).getByRole("checkbox", { name: "팀" });
    await expect(mine).toBeChecked();
    await expect(team).not.toBeChecked();

    await page.goto(MONTH);
    await expect(cell(page, "5월 14일")).toContainText("10:00 치과");
    await expect(cell(page, "5월 14일")).toContainText("계약서 검토");
    await expect(cell(page, "5월 14일")).toHaveAccessibleName(/태스크 1개 중 1개 남음, 구글 일정 1개/u);
    for (const day of ["5월 20일", "5월 21일", "5월 22일"]) {
      await expect(cell(page, day)).toContainText("제주 여행");
    }
    await expect(cell(page, "5월 23일")).not.toContainText("제주 여행");
    for (const day of ["5월 5일", "5월 12일", "5월 19일"]) {
      await expect(cell(page, day)).toContainText("분리수거");
    }
    await expect(details(page)).toContainText("10:00 – 11:00 · 내 일정");
    await expect(details(page).getByRole("checkbox")).toHaveCount(0);
    await expect(page.getByRole("checkbox", { name: "계약서 검토" })).toBeVisible();

    await page.goto("/settings");
    await showCalendar(page, "팀");
    await page.goto(MONTH);
    await expect(details(page).getByRole("listitem")).toHaveText([/회고/u, /치과/u]);
    await untilKept(page, "googleCalendar:page", "치과");

    // What this browser holds of it all, on screen and off.
    const held = [await page.content(), ...(await kept(page))].join();
    for (const secret of [...google.secrets, GOOGLE_CLIENT.secret]) {
      expect(held).not.toContain(secret);
    }

    const other = await (await browser.newContext({ baseURL: new URL(page.url()).origin })).newPage();
    await signIn(other, user);
    await other.goto(MONTH);
    await expect(cell(other, "5월 14일")).toContainText("치과");
    await untilKept(other, "googleCalendar:page", "치과");

    await page.goto("/settings");
    await section(page).getByRole("button", { name: "연결 끊기" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "끊기", exact: true }).click();
    await expect(section(page).getByRole("button", { name: "구글 캘린더 연결" })).toBeVisible();
    await expect.poll(() => google.revoked.length).toBe(1);
    for (const device of [page, other]) {
      await expect.poll(async () => (await kept(device)).join()).not.toContain("치과");
    }
    await expect(cell(other, "5월 14일")).not.toContainText("치과");
    await other.context().close();
  });

  test("일정은 끌리지 않는다", async ({ page, user }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await signIn(page, user);
    await ask(page, "mutation", "tasks:create", { title: "계약서 검토", dueDate: "2031-05-14" });
    await connectGoogle(page);
    await page.goto(MONTH);
    await expect(page.getByRole("button", { name: "계약서 검토 다른 날로 옮기기" })).toBeEnabled();
    const copy = page.locator("body > .shadow-popover[inert]");
    const drag = async (from: Locator) => {
      const [start, end] = [(await from.boundingBox())!, (await cell(page, "5월 21일").boundingBox())!];
      await page.mouse.move(start.x + 10, start.y + 8);
      await page.mouse.down();
      await page.mouse.move(end.x + 40, end.y + 60, { steps: 5 });
    };
    for (const event of [cell(page, "5월 14일").getByText("치과"), details(page).getByText("치과")]) {
      await drag(event);
      await expect(copy).toHaveCount(0);
      await page.mouse.up();
    }
    await expect(cell(page, "5월 21일")).not.toContainText("치과");
    // The 태스크 beside it does follow.
    await drag(cell(page, "5월 14일").getByText("계약서 검토"));
    await expect(copy).toHaveCount(1);
    await page.keyboard.press("Escape");
    await page.mouse.up();
  });

  test("구글에서 취소하면 까닭을 말하고, 연결되지 않는다", async ({ page, user }) => {
    await signIn(page, user);
    await page.goto("/settings");
    await section(page).getByRole("button", { name: "구글 캘린더 연결" }).click();
    await page.getByRole("link", { name: "취소" }).click();
    await expect(section(page).getByRole("alert")).toContainText("허용하지 않아");
    await expect(section(page).getByRole("button", { name: "구글 캘린더 연결" })).toBeVisible();
    await expect(page).toHaveURL(/\/settings#google-calendar$/u);
  });

  test("연결이 풀리면 캘린더가 알리고, 고른 캘린더 그대로 다시 연결한다", async ({ page, user }) => {
    await signIn(page, user);
    await connectGoogle(page);
    await showCalendar(page, "팀");
    google.forgetTokens();
    await page.goto(MONTH);
    await page.getByRole("main").getByRole("link", { name: "다시 연결" }).click();

    await expect(section(page).getByRole("alert")).toContainText("연결이 풀렸습니다");
    await section(page).getByRole("button", { name: "다시 연결" }).click();
    await page.getByRole("link", { name: "허용" }).click();
    await expect(section(page).getByRole("button", { name: "연결 끊기" })).toBeVisible();
    await expect(section(page).getByRole("alert")).toHaveCount(0);
    await expect(section(page).getByRole("checkbox", { name: "팀" })).toBeChecked();
    await page.goto(MONTH);
    await expect(details(page)).toContainText("회고");
    await expect(page.getByText(/연결이 풀렸습니다/u)).toHaveCount(0);
  });

  test("끊긴 채로는 지난번에 본 일정이 보이고, 연결은 고치지 못한다", async ({ page, user, network }) => {
    await signIn(page, user);
    await connectGoogle(page);
    await untilKept(page, "googleCalendar:status", "팀");
    await page.goto(MONTH);
    await untilKept(page, "googleCalendar:page", "치과");

    await network.cutBackend();
    await page.reload();
    await expect(cell(page, "5월 14일")).toContainText("치과");
    await page.goto("/settings");
    await expect(section(page).getByRole("checkbox", { name: "팀" })).toBeDisabled();
    await expect(section(page).getByRole("button", { name: "연결 끊기" })).toBeDisabled();
  });

  test("고른 것이 서버에 닿기 전에 연결이 끊기면 알리고, 떠나려 하면 묻고, 연결되면 저장한다", async ({
    page,
    user,
    network,
  }) => {
    await signIn(page, user);
    await connectGoogle(page);
    await network.cutBackend();
    await section(page).getByRole("checkbox", { name: "팀" }).check();
    expect(await asksToLeave(page)).toBe(true);
    await expect(page.getByText("아직 저장하지 못한 변경이 있습니다")).toBeVisible();

    await network.restoreBackend();
    await expect.poll(() => isShown(page, "팀")).toBe(true);
    await expect(page.getByText("아직 저장하지 못한 변경이 있습니다")).toHaveCount(0);
  });

  test("데스크톱 앱은 고르자마자 꺼도 저장한 뒤에 꺼진다", async ({ page, context, user, network }) => {
    await signIn(page, user);
    await connectGoogle(page);
    const desktop = await Desktop.of(context);
    await page.goto("/settings");
    network.holdMutations();
    await section(page).getByRole("checkbox", { name: "팀" }).check();
    const quitting = desktop.quit(page);
    await letPass(page, 300);
    network.releaseMutations();
    await quitting;

    const reopened = await context.newPage();
    await reopened.goto("/settings");
    await expect(section(reopened).getByRole("checkbox", { name: "팀" })).toBeChecked();
    expect(await isShown(reopened, "팀")).toBe(true);
  });

  test("데스크톱 앱은 시스템 브라우저에서 연결한다", async ({ page, context, user }) => {
    const desktop = await Desktop.of(context);
    await signIn(page, user);
    await page.goto("/settings");
    await section(page).getByRole("button", { name: "구글 캘린더 연결" }).click();
    await expect.poll(() => desktop.opened.length).toBe(1);
    await expect(section(page).getByRole("status")).toContainText("브라우저에서");
    await expect(page).toHaveURL(/\/settings$/u);

    const answer = await fetch(google.consent(desktop.opened[0]), { redirect: "manual" });
    const back = new URL(answer.headers.get("Location")!);
    expect(back.origin).toBe(`http://127.0.0.1:${LOOPBACK_PORT}`);
    await desktop.comeBack(back.searchParams.get("code")!);
    await expect(section(page).getByRole("checkbox", { name: "내 일정" })).toBeChecked();

    await page.goto(MONTH);
    await details(page).getByRole("link", { name: "치과" }).click();
    await expect.poll(() => desktop.opened.at(-1)).toBe("https://www.google.com/calendar/event?eid=1");
  });

  test("연결하지 않은 사람의 로그인과 화면은 그대로다", async ({ page, user }) => {
    await signIn(page, user);
    await page.goto(MONTH);
    await expect(cell(page, "5월 14일")).toBeVisible();
    await expect(page.getByText(/구글/u)).toHaveCount(0);
    await logOut(page);
    await expect(loginButton(page)).toBeVisible();
    await expect(page.getByText(/캘린더/u)).toHaveCount(0);
    await signIn(page, user);
    expect(google.secrets).toEqual([]);
  });

  test.describe("손가락으로", () => {
    test.use({ hasTouch: true, isMobile: true });

    test("설정과 캘린더가 넘치지 않고 누를 만하다", async ({ page, user }) => {
      await signIn(page, user);
      await connectGoogle(page);
      await expectNoFaults(page, "설정");
      await page.setViewportSize({ width: 1194, height: 834 });
      await page.goto(MONTH);
      await expect(cell(page, "5월 14일")).toContainText("치과");
      await expectNoFaults(page, "캘린더");
      await page.setViewportSize({ width: 390, height: 844 });
      await cell(page, "5월 14일").tap();
      await expect(details(page)).toContainText("치과");
      await expectNoFaults(page, "날짜 상세", [[390, 844]]);
    });
  });
});
