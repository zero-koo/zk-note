/** The 노트 그래프 (zk-note#144, DESIGN.md 「노트 그래프」): the links it draws and says, what it leaves out, and the ways to move about it. */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { expectNoFaults } from "./layout.ts";
import { ask, body, saveElsewhere } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const graph = (page: Page) => page.getByRole("img", { name: /이어진 그래프/u });
/** The dot of a 노트. Pointed at, it is drawn a second time over the rest. */
const dot = (page: Page, title: string) => graph(page).locator(`[data-note="${title}"]`).first().locator("circle").last();
const dots = (page: Page) => graph(page).locator("svg > g:not([data-pointed]) [data-note]");
const pointed = (page: Page) => graph(page).locator("[data-pointed] [data-note]");
const list = (page: Page) => page.getByRole("list", { name: "이어진 노트" });
const row = (page: Page, title: string) =>
  list(page)
    .getByRole("listitem")
    .filter({ has: page.getByRole("link", { name: title }) });
const view = (page: Page, name: "그래프" | "목록") =>
  page.getByRole("group", { name: "보기" }).getByRole("button", { name }).click();
const middleOf = async (page: Page, title: string) => {
  const { x, y, width, height } = (await dot(page, title).boundingBox())!;
  return { x: x + width / 2, y: y + height / 2, width };
};

const linkTo = (noteId: string, title: string) => ({ type: "wikiLink", attrs: { noteId, title } });
const text = (value: string) => ({ type: "text", text: value });
const create = async (page: Page, title: string) => (await ask(page, "mutation", "notes:create", { title })) as string;
const write = (page: Page, noteId: string, ...content: object[]) =>
  saveElsewhere(page, noteId, { type: "doc", content: [{ type: "paragraph", content }] });

/** 이사 links to 짐 싸기 and 계약, and 짐 싸기 to 상자. 여행 and 제주 are tied to each other, and 혼자 to nothing. */
async function notes(page: Page) {
  const [box, packing, contract, moving, jeju, trip] = [
    await create(page, "상자"),
    await create(page, "짐 싸기"),
    await create(page, "계약"),
    await create(page, "이사"),
    await create(page, "제주"),
    await create(page, "여행"),
  ];
  await create(page, "혼자");
  await write(page, packing, linkTo(box, "상자"), text(" #집/짐"));
  await write(page, moving, linkTo(packing, "짐 싸기"), linkTo(contract, "계약"), text(" #집"));
  await write(page, trip, linkTo(jeju, "제주"));
  return { box, packing, contract, moving, jeju, trip };
}

test.describe("노트 그래프", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  // `network` first: it must be there before the browser opens the app.
  test.beforeEach(({ network: _, page, user }) => signIn(page, user));

  test("노트와 링크가 보이고, 가리키면 이어진 것만 또렷하고, 누르면 노트가 열리고, 돌아오면 그 자리다", async ({ page }) => {
    await notes(page);
    await page.getByRole("link", { name: "노트 그래프" }).click();
    await expect(page.getByText("노트 6개 · 링크 4개")).toBeVisible();
    await expect(dots(page)).toHaveCount(6);
    for (const title of ["이사", "짐 싸기", "여행"]) {
      await expect(graph(page).getByText(title, { exact: true })).toBeVisible();
    }

    const place = await middleOf(page, "이사");
    await page.mouse.move(place.x + 2, place.y + 2);
    await expect(pointed(page)).toHaveCount(3);
    await expect(pointed(page).and(page.locator('[data-note="상자"]'))).toHaveCount(0);

    await page.mouse.click(place.x, place.y);
    await expect(page.getByLabel("노트 제목")).toHaveValue("이사");
    await page.goBack();
    await expect(dots(page)).toHaveCount(6);
    const back = await middleOf(page, "이사");
    expect(back.x).toBeCloseTo(place.x, 0);
    expect(back.y).toBeCloseTo(place.y, 0);
  });

  test("노트에서 열면 그 노트와 바로 이어진 것만 보이고, 전체로 바꿀 수 있다", async ({ page }) => {
    const { packing } = await notes(page);
    await page.goto(`/notes/${packing}`);
    await page.getByRole("button", { name: "노트 메뉴" }).click();
    await page.getByRole("menuitem", { name: "이어진 노트를 그래프로 보기" }).click();
    await expect(dots(page)).toHaveCount(3);
    for (const title of ["짐 싸기", "이사", "상자"]) {
      await expect(dot(page, title)).toBeVisible();
    }

    await page.getByRole("button", { name: "전체" }).click();
    await expect(dots(page)).toHaveCount(6);
    await page.getByRole("button", { name: "이 노트 둘레" }).click();
    await expect(dots(page)).toHaveCount(3);
    await page.getByRole("main").getByRole("link", { name: "짐 싸기" }).click();
    await expect(page.getByLabel("노트 제목")).toHaveValue("짐 싸기");
  });

  test("태그와 프로젝트로 거르고, 이어지지 않은 노트와 데일리 노트는 켜야 보인다", async ({ page }) => {
    const { moving, contract, box } = await notes(page);
    const projectId = await ask(page, "mutation", "projects:create", { name: "새 집" });
    for (const noteId of [moving, contract]) {
      await ask(page, "mutation", "noteProjects:apply", { key: noteId, noteId, from: null, to: projectId });
    }
    const daily = (await ask(page, "mutation", "dailyNotes:open", { date: "2026-01-02" })) as string;
    await write(page, daily, linkTo(box, "상자"));
    await page.goto("/notes/graph");
    await expect(dots(page)).toHaveCount(6);
    await expect(page.getByRole("list", { name: "점의 색" })).toContainText("새 집");

    await page.getByRole("button", { name: "이어지지 않은 노트" }).click();
    // 혼자, and today's 노트 is a day's.
    await expect(dots(page)).toHaveCount(7);
    await page.getByRole("button", { name: "이어지지 않은 노트" }).click();
    await page.getByRole("main").getByRole("button", { name: "데일리 노트", exact: true }).click();
    await expect(dots(page)).toHaveCount(7);
    await page.getByRole("main").getByRole("button", { name: "데일리 노트", exact: true }).click();

    await page.getByRole("main").getByRole("button", { name: "태그", exact: true }).click();
    await page.getByRole("menuitemradio", { name: "#집", exact: true }).click();
    // 짐 싸기 has #집/짐, which is under it.
    await expect(dots(page)).toHaveCount(2);
    await expect(dot(page, "짐 싸기")).toBeVisible();
    await page.reload();
    await expect(dots(page)).toHaveCount(2);
    await page.getByRole("button", { name: "태그: #집" }).click();
    await page.getByRole("menuitem", { name: "태그 필터 해제" }).click();

    await page.getByRole("main").getByRole("button", { name: "프로젝트", exact: true }).click();
    await page.getByRole("menuitemradio", { name: "새 집" }).click();
    await expect(dots(page)).toHaveCount(2);
    await expect(dot(page, "계약")).toBeVisible();
  });

  test("거른 프로젝트에 노트가 없어져도 풀 수 있고, 데일리 노트에만 링크가 있으면 그렇게 알린다", async ({ page }) => {
    const projectId = (await ask(page, "mutation", "projects:create", { name: "빈 집" })) as string;
    const noteId = await create(page, "상자");
    const daily = (await ask(page, "mutation", "dailyNotes:open", { date: "2026-01-02" })) as string;
    await write(page, daily, linkTo(noteId, "상자"));
    await page.goto(`/notes/graph?project=${projectId}`);
    await expect(page.getByText("서로 이어진 것이 없습니다")).toBeVisible();
    await page.getByRole("button", { name: "프로젝트: 빈 집" }).click();
    await page.getByRole("menuitem", { name: "프로젝트 필터 해제" }).click();
    await expect(page.getByText("데일리 노트와 이어진 것만 있습니다")).toBeVisible();
    await page.getByRole("main").getByRole("button", { name: "데일리 노트", exact: true }).click();
    await expect(dots(page)).toHaveCount(2);
  });

  test("보이는 이름은 서로 겹치지 않고, ⌘ 를 누른 채 점 옆을 눌러도 새 탭에서 열린다", async ({ page }) => {
    const names = Array.from({ length: 14 }, (_, i) => `${i} WWW Weekly MEMO 회의에서 정한 것`);
    const ids: string[] = [];
    for (const name of names) {
      ids.push(await create(page, name));
    }
    await write(page, await create(page, "모음"), ...ids.map((id, i) => linkTo(id, names[i])));
    await page.goto("/notes/graph");
    await expect(dots(page)).toHaveCount(15);
    const labels = graph(page).locator("text");
    await expect.poll(() => labels.count()).toBeGreaterThan(1);
    const over = await labels.evaluateAll((all) => {
      const boxes = all.map((one) => one.getBoundingClientRect());
      return boxes.flatMap((a, i) =>
        boxes
          .slice(i + 1)
          .filter((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)
          .map((b) => [a.toJSON(), b.toJSON()]),
      );
    });
    expect(over).toEqual([]);

    const { x, y, width } = await middleOf(page, names[0]);
    const beside = y - width / 2 - 1.5;
    await page.mouse.move(x, beside);
    await expect(pointed(page)).toHaveCount(2);
    const opened = page.context().waitForEvent("page");
    await page.keyboard.down("ControlOrMeta");
    await page.mouse.click(x, beside);
    await page.keyboard.up("ControlOrMeta");
    await expect((await opened).getByLabel("노트 제목")).toHaveValue(names[0]);
    await expect(page).toHaveURL(/\/notes\/graph/u);
  });

  test("그래프를 그리는 코드는 그래프를 볼 때만 받는다", async ({ page }) => {
    await notes(page);
    const drawing: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("NoteGraphCanvas")) {
        drawing.push(request.url());
      }
    });
    await page.goto("/notes/graph?view=list");
    await expect(list(page).getByRole("listitem")).toHaveCount(6);
    expect(drawing).toEqual([]);
    await view(page, "그래프");
    await expect(dots(page)).toHaveCount(6);
    expect(drawing).not.toEqual([]);
  });

  test("같은 연결을 목록으로 읽고, 키보드로 노트를 연다", async ({ page }) => {
    await notes(page);
    await page.goto("/notes/graph");
    await view(page, "목록");
    await expect(list(page).getByRole("listitem")).toHaveCount(6);
    await expect(row(page, "이사")).toContainText("이 노트가 가리키는 노트: 계약, 짐 싸기");
    await expect(row(page, "짐 싸기")).toContainText("이 노트가 가리키는 노트: 상자");
    await expect(row(page, "짐 싸기")).toContainText("이 노트를 가리키는 노트: 이사");
    await row(page, "이사").getByRole("link").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByLabel("노트 제목")).toHaveValue("이사");
  });

  test("휴지통에 있는 노트는 바로 사라지고, 서버에 닿지 않아도 그래프가 보인다", async ({ page, network }) => {
    const { packing } = await notes(page);
    await page.goto("/notes/graph");
    await expect(dots(page)).toHaveCount(6);
    await untilKept(page, "noteGraph:get", "이사");
    await untilKept(page, "tree:get", "짐 싸기");
    await network.cutBackend();
    await page.reload();
    await expect(dots(page)).toHaveCount(6);

    await page.getByRole("button", { name: "짐 싸기 메뉴" }).click();
    await page.getByRole("menuitem", { name: "휴지통으로 옮기기" }).click();
    // 상자 was tied to it alone.
    await expect(dots(page)).toHaveCount(4);
    await view(page, "목록");
    await expect(list(page)).not.toContainText("짐 싸기");
    await network.restoreBackend();
    await page.goto(`/notes/graph?note=${packing}`);
    await expect(page.getByText("이 노트는 노트 그래프에 없습니다", { exact: false })).toBeVisible();
  });

  test("휠로 옮기고 Ctrl 휠로 키우며, 끌다가 놓은 것은 누른 것이 아니다", async ({ page }) => {
    await notes(page);
    await page.goto("/notes/graph");
    await expect(dots(page)).toHaveCount(6);
    const before = await middleOf(page, "이사");
    await page.mouse.move(before.x, before.y);
    await page.mouse.wheel(60, 40);
    await expect.poll(async () => (await middleOf(page, "이사")).x).toBeCloseTo(before.x - 60, 0);
    await page.mouse.move(before.x - 60, before.y - 40);
    // Moving draws nothing anew, or a thousand 노트 would not keep up with the hand (ADR-0047).
    const redrawn = await graph(page)
      .locator("svg")
      .evaluateHandle((svg) => {
        const seen: string[] = [];
        new MutationObserver((all) => seen.push(...all.map(({ type }) => type))).observe(svg, {
          ...{ subtree: true, childList: true, attributes: true, characterData: true },
        });
        return seen;
      });
    await page.mouse.down();
    await page.mouse.move(before.x, before.y, { steps: 4 });
    await expect.poll(async () => (await middleOf(page, "이사")).x).toBeCloseTo(before.x, 0);
    expect(await redrawn.jsonValue()).toEqual([]);
    await page.mouse.up();
    await expect(page).toHaveURL(/\/notes\/graph/u);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -20);
    await page.keyboard.up("Control");
    await expect.poll(async () => (await middleOf(page, "이사")).width).toBeGreaterThan(before.width * 1.1);
  });

  test("작게 줄여도 끌면 움직이고, 크게 키워 멀리 끌어도 노트 하나는 보인다", async ({ page }) => {
    await notes(page);
    await page.goto("/notes/graph");
    await expect(dots(page)).toHaveCount(6);
    const frame = (await graph(page).boundingBox())!;
    const [x, y] = [frame.x + frame.width / 2, frame.y + frame.height / 2];
    const drag = async (dx: number, dy: number) => {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y + dy, { steps: 4 });
      await page.mouse.up();
    };
    for (let i = 0; i < 4; i++) {
      await page.getByRole("button", { name: "축소" }).click();
    }
    const before = await middleOf(page, "이사");
    await drag(60, 40);
    const after = await middleOf(page, "이사");
    expect(after.x - before.x).toBeCloseTo(60, 0);
    expect(after.y - before.y).toBeCloseTo(40, 0);

    for (let i = 0; i < 8; i++) {
      await page.getByRole("button", { name: "확대" }).click();
    }
    for (const [dx, dy] of [
      [3000, 3000],
      [-3000, 3000],
      [-3000, -3000],
      [3000, -3000],
    ]) {
      await drag(dx, dy);
      const seen = () =>
        dots(page).evaluateAll(
          (all) =>
            all.filter((one) => {
              const { left, right, top, bottom } = one.getBoundingClientRect();
              const box = one.closest("[role=img]")!.getBoundingClientRect();
              return right > box.left && left < box.right && bottom > box.top && top < box.bottom;
            }).length,
        );
      await expect.poll(seen, `${dx}, ${dy}`).toBeGreaterThan(0);
    }
  });
});

test.describe("노트 그래프: 손가락", () => {
  test.use({ hasTouch: true, isMobile: true });
  test.beforeEach(async ({ network: _, page, user }) => {
    await signIn(page, user);
    await page.setViewportSize({ width: 390, height: 844 });
  });

  test("두 손가락으로 키우고 한 손가락으로 옮기며, 처음 누르면 고르고 다시 누르면 연다", async ({ page }) => {
    await notes(page);
    await page.goto("/notes");
    await page.getByRole("link", { name: "노트 그래프" }).tap();
    await expect(dots(page)).toHaveCount(6);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: string, ...points: [number, number][]) =>
      cdp.send("Input.dispatchTouchEvent", {
        type: type as "touchStart",
        touchPoints: points.map((at, id) => ({ x: at[0], y: at[1], id })),
      });
    const first = await middleOf(page, "이사");
    const frame = (await graph(page).boundingBox())!;
    const [x, y] = [frame.x + frame.width / 2, frame.y + frame.height / 2];

    await touch("touchStart", [x - 40, y], [x + 40, y]);
    for (const apart of [50, 55, 60]) {
      await touch("touchMove", [x - apart, y], [x + apart, y]);
    }
    await touch("touchEnd");
    await expect.poll(async () => (await middleOf(page, "이사")).width / first.width).toBeCloseTo(1.5, 1);

    const large = await middleOf(page, "이사");
    await touch("touchStart", [x, y]);
    for (const by of [10, 20, 40]) {
      await touch("touchMove", [x - by, y - by / 2]);
    }
    await touch("touchEnd");
    await expect.poll(async () => (await middleOf(page, "이사")).x).toBeCloseTo(large.x - 40, 0);
    await expect(page).toHaveURL(/\/notes\/graph/u);

    await page.getByRole("button", { name: "모두 보기" }).tap();
    const { x: atX, y: atY } = await middleOf(page, "이사");
    // Beside it, as a finger does.
    await page.touchscreen.tap(atX + 10, atY + 6);
    await expect(page.getByText("이어진 노트 2개")).toBeVisible();
    await page.touchscreen.tap(atX + 10, atY + 6);
    await expect(page.getByLabel("노트 제목")).toHaveValue("이사");
  });

  test("그래프와 목록이 어느 폭에서도 넘치지 않고 누르기에 넓다", async ({ page }) => {
    const { packing } = await notes(page);
    await page.goto(`/notes/graph?note=${packing}`);
    await expect(dots(page)).toHaveCount(3);
    await expectNoFaults(page, "이 노트 둘레");
    await page.goto("/notes/graph");
    await expect(dots(page)).toHaveCount(6);
    await expectNoFaults(page, "노트 그래프");
    await view(page, "목록");
    await expectNoFaults(page, "이어진 노트 목록");
    await expect(body(page)).toHaveCount(0);
  });
});
