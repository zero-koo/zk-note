/** A 프로젝트 as a 보드 (zk-note#79, DESIGN.md 「프로젝트 보드」): the cards, the ways to move one, and what stays when the server is out of reach. */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { drafts, forgetKept, untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { expectNoFaults } from "./layout.ts";
import { shifts, untilLoaded, untilWaitShows, watchLoading } from "./layout-shift.ts";
import { ask } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const board = (page: Page) => page.getByRole("group", { name: "보드" });
const column = (page: Page, name: string) => board(page).getByRole("region", { name, exact: true });
const cards = (page: Page, name: string) => column(page, name).getByRole("listitem");
const card = (page: Page, title: string) => board(page).getByRole("listitem").filter({ hasText: title });
const view = (page: Page, name: string) => page.getByRole("group", { name: "보기" }).getByRole("button", { name });
const allSent = (page: Page) => expect.poll(() => drafts(page)).toEqual([]);

async function newProject(page: Page): Promise<string> {
  return (await ask(page, "mutation", "projects:create", { name: "이사" })) as string;
}
async function create(page: Page, projectId: string, title: string, more: object = {}): Promise<string> {
  return (await ask(page, "mutation", "tasks:create", { title, status: "todo", projectId, ...more })) as string;
}
const statusOf = async (page: Page, taskId: string) =>
  ((await ask(page, "query", "tasks:get", { taskId })) as { task: { status: string } }).task.status;

async function openBoard(page: Page, projectId: string): Promise<void> {
  await page.goto(`/projects/${projectId}`);
  await view(page, "보드").click();
  await expect(board(page)).toBeVisible();
}

/** Presses the card and moves it over `to`, without letting go. */
async function dragOver(page: Page, title: string, to: string): Promise<void> {
  await card(page, title).getByRole("link").hover();
  await page.mouse.down();
  const box = (await column(page, to).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 });
}

test.describe("보드", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  // `network` first: it must be there before the browser opens the app.
  test.beforeEach(({ network: _, page, user }) => signIn(page, user));

  test("고른 뷰는 프로젝트마다 남고, 카드는 제 상태의 칸에 최근 것부터 있다", async ({ page }) => {
    const projectId = await newProject(page);
    const other = (await ask(page, "mutation", "projects:create", { name: "여행" })) as string;
    await create(page, other, "비행기 예약");
    const parentId = await create(page, projectId, "짐 싸기", { status: "in_progress" });
    const childId = await create(page, projectId, "책 싸기", { parentId, kind: "bug", dueDate: "2020-01-02" });
    await ask(page, "mutation", "criteria:add", { taskId: childId, text: "상자 셋" });
    const blockerId = await create(page, projectId, "상자 사기");
    await ask(page, "mutation", "tasks:addBlocker", { taskId: childId, blockerId });
    await create(page, projectId, "그만둔 일", { status: "canceled" });

    await openBoard(page, projectId);
    await expect(board(page).getByRole("region")).toHaveCount(5);
    for (const name of ["초안", "할 일", "진행 중", "리뷰 중", "완료"]) {
      await expect(column(page, name)).toBeVisible();
    }
    // The 선행 작업 was added to it last.
    await expect(cards(page, "할 일").getByRole("link")).toHaveText(["책 싸기", "상자 사기"]);
    const child = card(page, "책 싸기");
    for (const text of ["#2", "짐 싸기", "버그", "막힘", "완료 조건 0/1", "1.2"]) {
      await expect(child).toContainText(text);
    }
    await expect(page.getByText("그만둔 일")).toHaveCount(0);

    // The filters are the list's.
    await page.getByRole("button", { name: "안 하기로 함", exact: true }).click();
    await expect(board(page).getByRole("region")).toHaveCount(1);
    await expect(cards(page, "안 하기로 함")).toHaveCount(1);
    await view(page, "목록").click();
    await expect(page.getByRole("list", { name: "안 하기로 함" }).getByRole("listitem")).toHaveCount(1);
    await view(page, "보드").click();

    await page.reload();
    await expect(cards(page, "할 일")).toHaveCount(2);
    await page.goto(`/projects/${other}`);
    await expect(page.getByRole("checkbox", { name: "비행기 예약" })).toBeVisible();
    await expect(board(page)).toHaveCount(0);
  });

  test("끌어 놓으면 상태가 바뀌고, Esc 와 제자리는 그대로 두고, 누르면 열린다", async ({ page }) => {
    const projectId = await newProject(page);
    const taskId = await create(page, projectId, "짐 싸기");
    const blockerId = await create(page, projectId, "상자 사기", { status: "in_progress" });
    await ask(page, "mutation", "tasks:addBlocker", { taskId, blockerId });
    await openBoard(page, projectId);

    await dragOver(page, "짐 싸기", "완료");
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await dragOver(page, "짐 싸기", "할 일");
    await page.mouse.up();
    await expect(cards(page, "할 일")).toHaveText(/짐 싸기/u);
    await expect(page).toHaveURL(new RegExp(`/projects/${projectId}$`, "u"));

    // 막힘 is shown, and stops nothing.
    await dragOver(page, "짐 싸기", "진행 중");
    await page.mouse.up();
    await expect(cards(page, "진행 중").first()).toContainText("짐 싸기");
    await expect(cards(page, "진행 중").first()).toContainText("막힘");
    await expect(cards(page, "할 일")).toHaveCount(0);
    await expect.poll(() => statusOf(page, taskId)).toBe("in_progress");
    // Only a drag that has ended leaves the look of the card behind.
    await expect(page.getByText("짐 싸기", { exact: true })).toHaveCount(1);

    await card(page, "짐 싸기").click();
    await expect(page).toHaveURL(new RegExp(`/tasks/${taskId}$`, "u"));
    await page.goBack();
    await expect(cards(page, "진행 중")).toHaveCount(2);
  });

  test("키보드로 메뉴에서 상태를 바꾸면 옮겨 간 카드에 초점이 있다", async ({ page }) => {
    const projectId = await newProject(page);
    const taskId = await create(page, projectId, "짐 싸기");
    await openBoard(page, projectId);
    await card(page, "짐 싸기").getByRole("link").focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitemradio", { name: "초안" })).toBeFocused();
    for (const name of ["할 일", "진행 중"]) {
      await page.keyboard.press("ArrowDown");
      await expect(page.getByRole("menuitemradio", { name })).toBeFocused();
    }
    await page.keyboard.press("Enter");
    await expect(cards(page, "진행 중")).toHaveCount(1);
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(card(page, "짐 싸기").getByRole("button", { name: "짐 싸기 메뉴" })).toBeFocused();
    await expect(page.getByRole("status").filter({ hasText: "짐 싸기: 진행 중" })).toHaveCount(1);
    await expect.poll(() => statusOf(page, taskId)).toBe("in_progress");
  });

  test("옮겨 간 칸이 걸러져 보이지 않으면, 나중에 그 칸을 열어도 초점을 빼앗지 않는다", async ({ page }) => {
    const projectId = await newProject(page);
    await create(page, projectId, "짐 싸기");
    await openBoard(page, projectId);
    await page.getByRole("button", { name: /^할 일/u }).click();
    await expect(board(page).getByRole("region")).toHaveCount(1);
    await card(page, "짐 싸기").getByRole("button", { name: "짐 싸기 메뉴" }).press("Enter");
    await page.getByRole("menuitemradio", { name: "진행 중" }).press("Enter");
    await expect(cards(page, "할 일")).toHaveCount(0);
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(board(page)).toBeFocused();
    const all = page.getByRole("button", { name: /^전체/u });
    await all.press("Enter");
    await expect(cards(page, "진행 중")).toHaveCount(1);
    await expect(all).toBeFocused();
  });

  test("오른쪽 클릭 메뉴로도 바꾸고, 열린 메뉴 위에서 누르고 움직여도 카드가 끌리지 않는다", async ({ page }) => {
    const projectId = await newProject(page);
    const taskId = await create(page, projectId, "짐 싸기");
    await create(page, projectId, "상자 사기", { status: "in_progress" });
    await openBoard(page, projectId);
    await card(page, "짐 싸기").click({ button: "right" });
    await page.getByRole("menuitemradio", { name: "리뷰 중" }).click();
    await expect(cards(page, "리뷰 중")).toHaveCount(1);
    await expect.poll(() => statusOf(page, taskId)).toBe("in_review");
    await expect(page.getByRole("menu")).toHaveCount(0);

    await card(page, "짐 싸기").hover();
    await card(page, "짐 싸기").getByRole("button", { name: "짐 싸기 메뉴" }).click();
    await expect(page.getByRole("menu")).toBeVisible();
    // The press that closes the menu is on another card.
    const other = (await card(page, "상자 사기").boundingBox())!;
    const to = (await column(page, "완료").boundingBox())!;
    await page.mouse.move(other.x + 40, other.y + 40);
    await page.mouse.down();
    await page.mouse.move(to.x + 60, to.y + 200, { steps: 5 });
    await expect(page.getByText("짐 싸기", { exact: true })).toHaveCount(1);
    await page.mouse.up();
    await expect(cards(page, "완료")).toHaveCount(0);
    await expect(cards(page, "리뷰 중")).toHaveCount(1);
  });

  test("서버에 닿지 않아도 보드가 바로 보이고, 끌어 옮긴 것은 맨 위에 남았다가 연결되면 올라간다", async ({
    page,
    network,
  }) => {
    const projectId = await newProject(page);
    const taskId = await create(page, projectId, "짐 싸기");
    for (const title of ["전기 신청", "수도 신청"]) {
      await create(page, projectId, title, { status: "in_progress" });
    }
    await openBoard(page, projectId);
    await untilKept(page, "projects:get", "수도 신청");
    await allSent(page);

    await network.cutBackend();
    await page.reload();
    await expect(cards(page, "진행 중")).toHaveCount(2);
    await expect(page.getByText("마지막으로 본 내용", { exact: false })).toBeVisible();
    await dragOver(page, "짐 싸기", "진행 중");
    await page.mouse.up();
    const titles = cards(page, "진행 중").getByRole("link");
    await expect(titles).toHaveText(["짐 싸기", "수도 신청", "전기 신청"]);
    await expect.poll(async () => (await drafts(page)).length).toBe(1);
    await page.reload();
    await expect(titles).toHaveText(["짐 싸기", "수도 신청", "전기 신청"]);
    expect(await statusOf(page, taskId)).toBe("todo");

    await network.restoreBackend();
    await allSent(page);
    expect(await statusOf(page, taskId)).toBe("in_progress");
    await expect(titles).toHaveText(["짐 싸기", "수도 신청", "전기 신청"]);
  });

  test("처음 여는 보드는 칸의 자리를 보이다가, 튀지 않고 내용이 된다", async ({ page, network }) => {
    const projectId = await newProject(page);
    await create(page, projectId, "짐 싸기");
    await openBoard(page, projectId);
    await watchLoading(page);
    await forgetKept(page);
    network.holdAnswersOnceAsked("projects:get");
    await page.reload();
    await expect.poll(() => network.isHoldingAnswers).toBe(true);
    await untilWaitShows(page);
    const first = page.getByRole("main").locator("[class*='@container']").first();
    const place = (await first.boundingBox())!;
    network.releaseAnswers();
    await expect(cards(page, "할 일")).toHaveCount(1);
    await untilLoaded(page);
    expect(await first.boundingBox()).toEqual(place);
    // The sidebar has lists of its own to wait for: `loading.spec.ts` looks at those.
    expect((await shifts(page)).filter((moved) => !moved.startsWith("sidebar"))).toEqual([]);
  });

  test("완료 칸은 최근에 닫은 열 개만 보이고 더 볼 수 있다", async ({ page }) => {
    const projectId = await newProject(page);
    const ids: string[] = [];
    for (let i = 1; i <= 12; i++) {
      ids.push(await create(page, projectId, `일 ${i}`));
    }
    for (const taskId of ids) {
      await ask(page, "mutation", "tasks:updateStatus", { taskId, status: "done" });
    }
    await openBoard(page, projectId);
    await expect(cards(page, "완료")).toHaveCount(10);
    await expect(cards(page, "완료").getByRole("link").first()).toHaveText("일 12");
    await expect(column(page, "완료").getByRole("heading")).toHaveText("완료12");
    await column(page, "완료").getByRole("button", { name: "2개 더 있음" }).click();
    await expect(cards(page, "완료")).toHaveCount(12);
  });
});

test.describe("보드: 좁은 창", () => {
  test.use({ viewport: { width: 900, height: 800 } });

  test("가로 끝으로 끌면 가려진 칸이 나오고, 다른 프로젝트의 보드는 처음 자리에서 열린다", async ({ page, user }) => {
    await signIn(page, user);
    const projectId = await newProject(page);
    const other = (await ask(page, "mutation", "projects:create", { name: "여행" })) as string;
    await create(page, other, "비행기 예약");
    await create(page, projectId, "짐 싸기");
    await openBoard(page, other);
    await openBoard(page, projectId);
    await expect(column(page, "완료")).not.toBeInViewport({ ratio: 0.5 });
    await card(page, "짐 싸기").getByRole("link").hover();
    await page.mouse.down();
    const { x, y, width, height } = (await board(page).boundingBox())!;
    await page.mouse.move(x + width - 40, y + height / 2, { steps: 5 });
    await expect(column(page, "완료")).toBeInViewport({ ratio: 0.99 });
    await page.mouse.up();
    await expect(cards(page, "완료")).toHaveCount(1);

    // Without a load, which would forget the place.
    await page.getByRole("navigation").getByRole("link", { name: "여행" }).click();
    await expect(cards(page, "할 일")).toHaveText(/비행기 예약/u);
    await expect.poll(() => board(page).evaluate((element) => element.scrollLeft)).toBe(0);
  });
});

test.describe("보드: 손가락", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("한 칸씩 보이고 메뉴로 바꾸며, 어느 폭에서도 화면은 옆으로 넘치지 않는다", async ({ page, user }) => {
    await signIn(page, user);
    const projectId = await newProject(page);
    const long = "2027년 상반기 이사 계획과 남은 위험을 정리한 회의록 supercalifragilisticexpialidocious";
    const taskId = await create(page, projectId, long, {
      kind: "bug",
      dueDate: "2020-01-02",
      tags: ["ready-for-agent"],
    });
    await create(page, projectId, "짐 싸기", { status: "in_review" });
    // Every status has its segment then, which together are wider than a phone. The first column with a card is still 할 일.
    await create(page, projectId, "그만둔 일", { status: "canceled" });
    await page.setViewportSize({ width: 390, height: 844 });
    await openBoard(page, projectId);
    await untilLoaded(page);

    // The first column with a card, and not the empty 초안.
    await expect(column(page, "할 일")).toBeInViewport({ ratio: 0.9 });
    await expect(column(page, "초안")).not.toBeInViewport({ ratio: 0.1 });
    await card(page, long)
      .getByRole("button", { name: `${long} 메뉴` })
      .tap();
    await page.getByRole("menuitemradio", { name: "진행 중" }).tap();
    await expect(cards(page, "진행 중")).toHaveCount(1);
    await expect.poll(() => statusOf(page, taskId)).toBe("in_progress");
    await expect(column(page, "할 일")).toBeInViewport({ ratio: 0.9 });
    await expectNoFaults(page, "보드");

    // Back from one column to all, it is again at the first with a card.
    await page.getByRole("button", { name: /^리뷰 중/u }).tap();
    await expect(board(page).getByRole("region")).toHaveCount(1);
    await page.getByRole("button", { name: /^전체/u }).tap();
    await expect(column(page, "진행 중")).toBeInViewport({ ratio: 0.9 });
  });
});
