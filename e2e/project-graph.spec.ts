/** A 프로젝트 as a 그래프 (zk-note#80, DESIGN.md 「프로젝트 그래프」): the ties it draws and says, the ways to move about it, and what stays when the server is out of reach. */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { expectNoFaults } from "./layout.ts";
import { untilLoaded } from "./layout-shift.ts";
import { ask } from "./notes.ts";
import { signIn } from "./sign-in.ts";

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const graph = (page: Page) => page.getByRole("group", { name: "그래프" });
const node = (page: Page, title: string) =>
  graph(page)
    .getByRole("listitem")
    .filter({ has: page.getByTitle(title, { exact: true }) });
const link = (page: Page, title: string) => node(page, title).getByRole("link");
const apart = (page: Page) => page.getByRole("list", { name: "선행 관계 없음" });
const boxOf = async (page: Page, title: string) => (await node(page, title).boundingBox())!;

async function dragFrom(page: Page, { x, y, width, height }: Box, dx: number, dy: number): Promise<void> {
  const [fromX, fromY] = [x + width / 2, y + height / 2];
  await page.mouse.move(fromX, fromY);
  await page.mouse.down();
  await page.mouse.move(fromX + dx, fromY + dy, { steps: 4 });
  await page.mouse.up();
}

const newProject = async (page: Page, name: string) => (await ask(page, "mutation", "projects:create", { name })) as string;
const create = async (page: Page, projectId: string, title: string, status = "todo") =>
  (await ask(page, "mutation", "tasks:create", { title, status, projectId })) as string;
const block = (page: Page, taskId: string, blockerId: string) =>
  ask(page, "mutation", "tasks:addBlocker", { taskId, blockerId });

async function openGraph(page: Page, projectId: string): Promise<void> {
  await page.goto(`/projects/${projectId}`);
  await page.getByRole("group", { name: "보기" }).getByRole("button", { name: "그래프" }).click();
  await untilLoaded(page);
}

/** 상자 사기 → 책 싸기 → 트럭 부르기, and 짐 풀기 which nothing is tied to. */
async function move(page: Page) {
  const projectId = await newProject(page, "이사");
  const buy = await create(page, projectId, "상자 사기");
  const pack = await create(page, projectId, "책 싸기");
  const truck = await create(page, projectId, "트럭 부르기");
  await create(page, projectId, "짐 풀기");
  await block(page, pack, buy);
  await block(page, truck, pack);
  return { projectId, buy, pack, truck };
}

test.describe("그래프", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  // `network` first: it must be there before the browser opens the app.
  test.beforeEach(({ network: _, page, user }) => signIn(page, user));

  test("선행 작업에서 다음 작업으로 이어지고, 고른 줄만 또렷하고, 누르면 열린다", async ({ page }) => {
    const { projectId, truck } = await move(page);
    const other = await newProject(page, "여행");
    await block(page, truck, await create(page, other, "면허 갱신", "in_progress"));
    const trashed = await create(page, projectId, "지운 일");
    await block(page, truck, trashed);
    await ask(page, "mutation", "tasks:trash", { taskId: trashed });
    await openGraph(page, projectId);

    await expect(graph(page).getByRole("listitem")).toHaveCount(4);
    const [buy, pack, last] = [
      await boxOf(page, "상자 사기"),
      await boxOf(page, "책 싸기"),
      await boxOf(page, "트럭 부르기"),
    ];
    expect(buy.x + buy.width).toBeLessThan(pack.x);
    expect(pack.x + pack.width).toBeLessThan(last.x);
    await expect(node(page, "상자 사기")).toContainText("시작 가능");
    await expect(node(page, "책 싸기")).toContainText("막힘");
    await expect(node(page, "면허 갱신")).toContainText("여행");
    await expect(apart(page).getByRole("listitem")).toHaveText(/짐 풀기/u);
    // What the lines draw is said too.
    await expect(link(page, "트럭 부르기")).toHaveAccessibleName(/선행 작업: 책 싸기, 면허 갱신/u);
    await expect(link(page, "상자 사기")).toHaveAccessibleName(/다음 작업: 책 싸기/u);

    await link(page, "상자 사기").hover();
    await expect(node(page, "면허 갱신")).toHaveCSS("opacity", "0.25");
    for (const title of ["상자 사기", "책 싸기", "트럭 부르기"]) {
      await expect(node(page, title)).toHaveCSS("opacity", "1");
    }
    await link(page, "책 싸기").click();
    await expect(page.getByLabel("태스크 제목")).toHaveValue("책 싸기");
  });

  test("서로 기다리는 태스크도 그리고, 닫힌 것은 바로 이어진 것만 보이다가 모두 볼 수 있다", async ({ page }) => {
    const { projectId, buy, truck } = await move(page);
    await block(page, buy, truck);
    const measured = await create(page, projectId, "방 재기", "done");
    await block(page, measured, await create(page, projectId, "집 보기", "done"));
    await block(page, buy, measured);
    await openGraph(page, projectId);
    await expect(graph(page).getByRole("listitem")).toHaveCount(4);
    // What is in the middle stays there when all is laid out anew.
    await page.getByRole("button", { name: "확대" }).click();
    const middle = (await graph(page).boundingBox())!;
    const far = ({ x, y, width, height }: { x: number; y: number; width: number; height: number }) =>
      Math.hypot(x + width / 2 - middle.x - middle.width / 2, y + height / 2 - middle.y - middle.height / 2);
    const places = await Promise.all(
      ["상자 사기", "책 싸기", "트럭 부르기", "방 재기"].map(async (name) => ({ title: name, box: await boxOf(page, name) })),
    );
    const { title, box } = places.reduce((near, one) => (far(one.box) < far(near.box) ? one : near));
    await page.getByRole("button", { name: "닫힌 태스크 1개 더 보기" }).click();
    await expect(graph(page).getByRole("listitem")).toHaveCount(5);
    const stayed = await boxOf(page, title);
    expect(stayed.x).toBeCloseTo(box.x, 0);
    expect(stayed.y).toBeCloseTo(box.y, 0);
    // The filters are the other views'.
    await page.getByRole("button", { name: "완료", exact: true }).click();
    await expect(node(page, "책 싸기")).toHaveCSS("opacity", "0.25");
    await expect(node(page, "방 재기")).toHaveCSS("opacity", "1");
  });

  test("다 들어가지 않으면 지금 할 수 있고 가장 많이 이어진 태스크부터 보인다", async ({ page }) => {
    const projectId = await newProject(page, "이사");
    let last = await create(page, projectId, "끝난 일 0", "done");
    for (let i = 1; i <= 8; i++) {
      const next = await create(page, projectId, i < 6 ? `끝난 일 ${i}` : `일 ${i}`, i < 6 ? "done" : "todo");
      await block(page, next, last);
      last = next;
    }
    await openGraph(page, projectId);
    await page.getByRole("button", { name: "닫힌 태스크 5개 더 보기" }).click();
    await expect(node(page, "일 6")).toBeInViewport({ ratio: 0.99 });
    await expect(node(page, "일 6")).toContainText("시작 가능");
    await expect(node(page, "끝난 일 0")).not.toBeInViewport();
  });

  test("화살표 키로 이어진 태스크를 오가고, 가려진 것은 보이는 자리로 온다", async ({ page }) => {
    const { projectId } = await move(page);
    await openGraph(page, projectId);
    for (let i = 0; i < 8; i++) {
      await page.getByRole("button", { name: "확대" }).click();
    }
    await page.getByRole("button", { name: "모두 보기" }).focus();
    await page.keyboard.press("Tab");
    await expect(link(page, "상자 사기")).toBeFocused();
    for (const title of ["책 싸기", "트럭 부르기"]) {
      await page.keyboard.press("ArrowRight");
      await expect(link(page, title)).toBeFocused();
      await expect(node(page, title)).toBeInViewport({ ratio: 0.99 });
    }
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Enter");
    await expect(page.getByLabel("태스크 제목")).toHaveValue("책 싸기");
  });

  test("휠로 옮기고 Ctrl 휠로 커지며, 태스크에 다녀와도 보던 자리다", async ({ page }) => {
    const { projectId } = await move(page);
    await openGraph(page, projectId);
    const before = await boxOf(page, "책 싸기");
    await page.mouse.move(before.x + 20, before.y + 20);
    await page.mouse.wheel(60, 40);
    await expect.poll(async () => (await boxOf(page, "책 싸기")).x).toBeCloseTo(before.x - 60, 0);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -20);
    await page.keyboard.up("Control");
    await expect.poll(async () => (await boxOf(page, "책 싸기")).width).toBeGreaterThan(before.width * 1.1);
    const zoomed = await boxOf(page, "책 싸기");
    await link(page, "책 싸기").click();
    await expect(page.getByLabel("태스크 제목")).toBeVisible();
    await page.goBack();
    await expect(node(page, "책 싸기")).toBeVisible();
    const back = await boxOf(page, "책 싸기");
    expect(back.x).toBeCloseTo(zoomed.x, 0);
    expect(back.width).toBeCloseTo(zoomed.width, 0);
  });

  test("그림이 상자보다 작아도 끌면 끈 만큼 움직인다", async ({ page }) => {
    const { projectId } = await move(page);
    await openGraph(page, projectId);
    await page.getByRole("button", { name: "축소" }).click();
    const before = await boxOf(page, "책 싸기");
    await dragFrom(page, before, 60, 40);
    const after = await boxOf(page, "책 싸기");
    expect(after.x - before.x).toBeCloseTo(60, 0);
    expect(after.y - before.y).toBeCloseTo(40, 0);
    await expect(page).toHaveURL(/\/projects\//u);
  });

  test("멀리 끌거나 상자가 작아져도 태스크 하나는 보인다", async ({ page }) => {
    // Little stands at the corners of one that many wait on: what is dragged there would leave the frame empty.
    const projectId = await newProject(page, "이사");
    const first = await create(page, projectId, "집 구하기");
    for (let i = 0; i < 10; i++) {
      await block(page, await create(page, projectId, `할 일 ${i}`), first);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await openGraph(page, projectId);
    await page.getByRole("button", { name: "확대" }).click();
    const frame = (await graph(page).boundingBox())!;
    const seen = () =>
      graph(page).evaluate((element) => {
        const view = element.getBoundingClientRect();
        return [...element.querySelectorAll("[data-node]")].filter((item) => {
          const { left, right, top, bottom } = item.getBoundingClientRect();
          const width = Math.min(right, view.right) - Math.max(left, view.left);
          const height = Math.min(bottom, view.bottom) - Math.max(top, view.top);
          return width > 40 && height > 40;
        }).length;
      });
    for (const [dx, dy] of [
      [3000, -3000],
      [3000, 3000],
      [-3000, -3000],
      [-3000, 3000],
    ]) {
      await dragFrom(page, frame, dx, dy);
      await expect.poll(seen, `${dx}, ${dy}`).toBeGreaterThan(0);
    }
    await dragFrom(page, frame, 3000, 3000);
    await page.setViewportSize({ width: 340, height: 640 });
    await expect.poll(seen).toBeGreaterThan(0);
  });

  test("휠로 조금씩 옮겨도 태스크 사이의 빈틈에 걸리지 않는다", async ({ page }) => {
    const { projectId } = await move(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await openGraph(page, projectId);
    for (let i = 0; i < 6; i++) {
      await page.getByRole("button", { name: "확대" }).click();
    }
    const frame = (await graph(page).boundingBox())!;
    await dragFrom(page, frame, 3000, 0);
    await expect(node(page, "트럭 부르기")).not.toBeInViewport();
    await page.mouse.move(frame.x + frame.width / 2, frame.y + frame.height / 2);
    for (let i = 0; i < 80; i++) {
      await page.mouse.wheel(20, 0);
    }
    await expect(node(page, "트럭 부르기")).toBeInViewport();
  });

  test("서버에 닿지 않아도 그려지고, 끊긴 채 끝낸 선행 작업을 안다", async ({ page, network }) => {
    const { projectId } = await move(page);
    await openGraph(page, projectId);
    await untilKept(page, "projects:get", "트럭 부르기");
    await network.cutBackend();
    await page.reload();
    await expect(graph(page).getByRole("listitem")).toHaveCount(3);
    await expect(node(page, "책 싸기")).toContainText("막힘");
    await page.getByRole("group", { name: "보기" }).getByRole("button", { name: "목록" }).click();
    await page.getByRole("checkbox", { name: "상자 사기", exact: true }).click();
    await page.getByRole("group", { name: "보기" }).getByRole("button", { name: "그래프" }).click();
    await expect(node(page, "책 싸기")).toContainText("시작 가능");
  });
});

test.describe("그래프: 손가락", () => {
  test.use({ hasTouch: true, isMobile: true });
  test.beforeEach(async ({ network: _, page, user }) => {
    await signIn(page, user);
    await page.setViewportSize({ width: 390, height: 844 });
  });

  test("두 손가락으로 키우고 한 손가락으로 옮기며, 처음 누르면 고르고 다시 누르면 연다", async ({ page }) => {
    const { projectId } = await move(page);
    await openGraph(page, projectId);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: string, ...points: [number, number][]) =>
      cdp.send("Input.dispatchTouchEvent", {
        type: type as "touchStart",
        touchPoints: points.map((at, id) => ({ x: at[0], y: at[1], id })),
      });
    const first = await boxOf(page, "상자 사기");
    const frame = (await graph(page).boundingBox())!;
    const [x, y] = [frame.x + frame.width / 2, frame.y + frame.height / 2];

    await touch("touchStart", [x - 30, y], [x + 30, y]);
    for (const reach of [40, 50, 60]) {
      await touch("touchMove", [x - reach, y], [x + reach, y]);
    }
    await touch("touchEnd");
    await expect.poll(async () => (await boxOf(page, "상자 사기")).width / first.width).toBeCloseTo(2, 0);

    const large = await boxOf(page, "상자 사기");
    await touch("touchStart", [x, y]);
    for (const by of [20, 40, 60]) {
      await touch("touchMove", [x + by, y + by / 2]);
    }
    await touch("touchEnd");
    await expect.poll(async () => (await boxOf(page, "상자 사기")).x).toBeCloseTo(large.x + 60, 0);

    await page.getByRole("button", { name: "모두 보기" }).tap();
    await link(page, "책 싸기").tap();
    await expect(page.getByText("선행 작업 1 · 다음 작업 1")).toBeVisible();
    await expectNoFaults(page, "그래프");
    await page.setViewportSize({ width: 390, height: 844 });
    await link(page, "책 싸기").tap();
    await expect(page.getByLabel("태스크 제목")).toHaveValue("책 싸기");
  });

  test("이어진 것이 없으면 그렇다고 하고 태스크를 늘어놓는다", async ({ page }) => {
    const projectId = await newProject(page, "이사");
    await create(page, projectId, "짐 풀기");
    await openGraph(page, projectId);
    await expect(page.getByText("아직 선행 작업으로 이어진 태스크가 없습니다", { exact: false })).toBeVisible();
    await expect(apart(page).getByRole("link", { name: /짐 풀기/u })).toBeVisible();
    await expectNoFaults(page, "이어진 것이 없는 그래프");
  });
});
