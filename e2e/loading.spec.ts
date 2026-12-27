/** What a screen shows until its content comes, and that nothing jumps as it does (zk-note#33). */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { forgetKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { announced, opacities, shifts, untilLoaded, untilWaitShows, watchLoading } from "./layout-shift.ts";
import { ask, body, openNewNote, saveElsewhere } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });

/** 체크박스 (ADR-0032), whose ticks are the 노트's own, one holding a list of its own. */
const plainChecks = {
  type: "bulletList",
  content: [
    { type: "listItem", attrs: { checked: true }, content: [paragraph("여권")] },
    {
      type: "listItem",
      attrs: { checked: false },
      content: [
        paragraph("충전기"),
        { type: "bulletList", content: [{ type: "listItem", attrs: { checked: false }, content: [paragraph("어댑터")] }] },
      ],
    },
  ],
};

/** What someone who has used the app for a while opens. */
async function fill(page: Page) {
  const create = async (path: string, args: object) => (await ask(page, "mutation", `${path}:create`, args)) as string;
  for (let day = 1; day <= 6; day++) {
    await ask(page, "mutation", "dailyNotes:open", { date: `2026-01-0${day}` });
  }
  const today = await page.evaluate(() => new Date().toLocaleDateString("sv"));
  const projectId = await create("projects", { name: "결제 이전" });
  // With that one, as many as the sidebar keeps room for.
  for (const name of ["이사", "여행"]) {
    await create("projects", { name });
  }
  const note = await create("notes", { title: "회의록" });
  const taskId = await create("tasks", {
    title: "계약서 검토",
    projectId,
    kind: "bug",
    dueDate: today,
    linkedNoteId: note,
    detail: JSON.stringify([paragraph("상세 첫 줄"), paragraph("상세 둘째 줄"), plainChecks]),
  });
  await ask(page, "mutation", "taskEvents:addComment", { taskId, body: "댓글" });
  for (let i = 0; i < 8; i++) {
    await create("tasks", { title: `할 일 ${i}`, projectId });
  }
  await ask(page, "mutation", "notes:trash", { noteId: await create("notes", { title: "지운 노트" }) });
  await saveElsewhere(page, note, {
    type: "doc",
    content: [
      paragraph("문단 #여행"),
      plainChecks,
      { type: "taskList", content: [{ type: "taskItem", attrs: { taskId }, content: [{ type: "paragraph" }] }] },
      ...Array.from({ length: 30 }, (_, i) => paragraph(`문단 ${i}`)),
    ],
  });
  return { note: `/notes/${note}`, task: `/tasks/${taskId}`, project: `/projects/${projectId}` };
}

/** A row with a chip on its second line is this much taller than one with words there. */
const ROW_SLACK = 4;

for (const [name, viewport] of [
  ["넓은 화면", { width: 1440, height: 1600 }],
  ["휴대폰", { width: 390, height: 844 }],
] as const) {
  test(`처음 여는 화면은 내용의 자리를 보이다가, 튀지 않고 내용이 된다: ${name}`, async ({ page, user, network }) => {
    await signIn(page, user);
    const { note, task, project } = await fill(page);
    await page.setViewportSize(viewport);
    await watchLoading(page);
    const main = page.getByRole("main");
    const screens = [
      ["/daily", "dailyNotes:list", page.getByLabel("노트 본문")],
      [note, "notes:get", page.getByText("문단 1", { exact: true })],
      ["/tasks", "taskChanges:page", main.getByRole("checkbox", { name: "계약서 검토" })],
      [task, "tasks:get", page.getByText("댓글", { exact: true })],
      [project, "projects:get", main.getByRole("checkbox", { name: "계약서 검토" })],
      ["/projects", "projects:overview", main.getByRole("link", { name: "결제 이전" })],
      ["/calendar", "calendar:range", page.locator("[data-date]").first()],
      ["/tags?tag=여행", "tags:list", main.getByRole("link", { name: /회의록/u })],
      ["/settings", "apiTokens:list", page.getByText("발급한 토큰이 없습니다.")],
      ["/templates", "noteTemplates:list", page.getByText("아직 템플릿이 없습니다.")],
      ["/notes/trash", "notes:trashed", main.getByRole("link", { name: "지운 노트" })],
      ["/tasks/trash", "tasks:trashed", page.getByText("휴지통이 비어 있습니다.")],
    ] as const;
    const plainCheckCounts = new Map([
      [note, 6],
      [task, 3],
    ]);
    const withRows: string[] = ["/tasks", project, "/projects"];
    const firstRow = main.locator("[class*='@container/row']").first();
    for (const [path, query, content] of screens) {
      await forgetKept(page);
      network.holdAnswersOnceAsked(query);
      await page.goto(path);
      await expect.poll(() => network.isHoldingAnswers).toBe(true);
      await untilWaitShows(page, path);
      await expect.poll(() => announced(page), path).toContain("불러오는 중");
      const place = withRows.includes(path) ? await firstRow.boundingBox() : null;
      network.releaseAnswers();
      await expect(content).toBeVisible();
      await untilLoaded(page);
      await expect(page.getByRole("checkbox", { name: /^체크박스/u })).toHaveCount(plainCheckCounts.get(path) ?? 0);
      // A placeholder of the wrong size leaves no shift behind: it goes, and what comes was not there before.
      const change = { y: 0, height: 0 };
      if (place) {
        const row = (await firstRow.boundingBox())!;
        change.y = row.y - place.y;
        // How tall the first of the 태스크 is depends on what it is of.
        change.height = path === "/tasks" ? 0 : Math.abs(row.height - place.height);
      }
      expect.soft(change.y, `${path} 첫 줄의 자리`).toBe(0);
      expect.soft(change.height, `${path} 첫 줄의 높이`).toBeLessThan(ROW_SLACK);
      expect.soft(await shifts(page), path).toEqual([]);
      const heard = (await announced(page)).filter((text) => text.includes("불러오는"));
      expect.soft(heard, path).toEqual(["불러오는 중"]);
    }
  });
}

test("태스크 화면을 불러온 뒤 속성 아래의 내용이 움직이지 않는다", async ({ page, user, network }) => {
  await signIn(page, user);
  const taskId = (await ask(page, "mutation", "tasks:create", { title: "계약서 검토" })) as string;
  await watchLoading(page);
  const emulation = await page.context().newCDPSession(page);
  const top = async (selector: string) => (await page.locator(selector).first().boundingBox())!.y;
  for (const isTouch of [false, true]) {
    await emulation.send("Emulation.setTouchEmulationEnabled", { enabled: isTouch });
    for (const width of [360, 390, 1280]) {
      const what = `${isTouch ? "터치" : "마우스"} ${width}px`;
      await page.setViewportSize({ width, height: 1200 });
      await forgetKept(page);
      network.holdAnswersOnceAsked("tasks:get");
      await page.goto(`/tasks/${taskId}`);
      await expect.poll(() => network.isHoldingAnswers).toBe(true);
      await untilWaitShows(page, what);
      expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(isTouch);
      const before = await top("main [data-loading] [class*='h-[19.2px]']");
      network.releaseAnswers();
      await expect(page.getByRole("heading", { name: "완료 조건" })).toBeVisible();
      await untilLoaded(page);
      expect.soft((await top("main article h2")) - before, what).toBe(0);
    }
  }
});

for (const statuses of [[], ["todo"], ["draft", "todo", "in_progress", "in_review", "done", "canceled"]]) {
  test(`상태가 ${statuses.length}가지여도 태스크를 불러온 뒤 새 태스크 줄이 움직이지 않는다`, async ({
    page,
    user,
    network,
  }) => {
    await signIn(page, user);
    const projectId = (await ask(page, "mutation", "projects:create", { name: "이사" })) as string;
    for (const status of statuses) {
      await ask(page, "mutation", "tasks:create", { title: `${status} 일`, status, projectId });
    }
    // Of the placeholder, then of the field that comes in its place.
    const line = page.locator("main .loading-shape .border.rounded-lg:not(.border-dashed)");
    const field = page.getByRole("main").getByRole("textbox", { name: "새 태스크" }).locator("..");
    // At 436 the filters are a few pixels too wide for one line.
    for (const width of [1440, 900, 436, 390]) {
      await page.setViewportSize({ width, height: 900 });
      for (const [path, query] of [
        ["/tasks", "taskChanges:page"],
        [`/projects/${projectId}`, "projects:get"],
      ]) {
        await forgetKept(page);
        network.holdAnswersOnceAsked(query);
        await page.goto(path);
        await expect.poll(() => network.isHoldingAnswers).toBe(true);
        const place = (await line.first().boundingBox())!;
        network.releaseAnswers();
        await expect(field).toBeVisible();
        await untilLoaded(page);
        expect.soft(Math.abs((await field.boundingBox())!.y - place.y), `${path} ${width}px`).toBeLessThan(2);
      }
    }
  });
}

test("금방 뜨면 기다리는 표시가 보이지 않는다", async ({ page, user }) => {
  await signIn(page, user);
  await expect(page.getByLabel("노트 본문")).toBeVisible();
  await untilLoaded(page);
  // Every frame a placeholder is to be seen, for how long the screen has waited. Places less than 0.1 seconds apart are one wait.
  await page.evaluate(() => {
    const seen: number[] = [];
    Object.assign(globalThis.window, { seen });
    let since = 0;
    let last = Number.NEGATIVE_INFINITY;
    const look = (now: number) => {
      const places = [...document.querySelectorAll("[data-loading]")];
      if (places.length > 0) {
        if (now - last > 100) {
          since = now;
        }
        last = now;
        if (places.some((el) => Number(getComputedStyle(el).opacity) > 0)) {
          seen.push(now - since);
        }
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await page.getByRole("link", { name: "프로젝트", exact: true }).click();
  await expect(page.getByText("아직 프로젝트가 없습니다")).toBeVisible();
  await page.getByRole("link", { name: "태스크", exact: true }).click();
  await expect(page.getByText("아직 태스크가 없습니다")).toBeVisible();
  const seen = await page.evaluate(() => (globalThis.window as unknown as { seen: number[] }).seen);
  // On a slow machine an answer can take longer; what shows then has waited its 0.2 seconds.
  expect(seen.filter((ms) => ms < 150)).toEqual([]);
});

test("오래 기다리던 화면에서 옮기면, 새 화면의 기다림은 처음부터 센다", async ({ page, user, network }) => {
  await signIn(page, user);
  await untilLoaded(page);
  await forgetKept(page);
  network.holdAnswersOnceAsked("projects:overview");
  await page.goto("/projects");
  // Until the screen asks, what shows is the spinner of the app opening.
  await expect.poll(() => network.isHoldingAnswers).toBe(true);
  await untilWaitShows(page);

  const shownAfterClick = page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const before = document.querySelector("main [data-loading]");
        let clickedAt = Number.POSITIVE_INFINITY;
        addEventListener(
          "click",
          () => {
            clickedAt = performance.now();
          },
          { capture: true, once: true },
        );
        const look = (now: number) => {
          const place = document.querySelector("main [data-loading]");
          if (place && place !== before && Number(getComputedStyle(place).opacity) > 0) {
            return resolve(now - clickedAt);
          }
          requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      }),
  );
  await page.getByRole("link", { name: "태스크", exact: true }).click();
  expect(await shownAfterClick).toBeGreaterThan(150);
  network.releaseAnswers();
});

test("움직임 줄이기를 켜면 기다리는 표시가 움직이지 않는다", async ({ page, user, network }) => {
  await signIn(page, user);
  const moving = () =>
    page.evaluate(() =>
      document
        .getAnimations()
        .filter((a) => a.playState === "running" && a.effect?.getComputedTiming().duration !== 0)
        .map((a) => (a as CSSAnimation).animationName),
    );
  const open = async () => {
    await forgetKept(page);
    network.holdAnswersOnceAsked("projects:overview");
    await page.goto("/projects");
    await expect.poll(() => network.isHoldingAnswers).toBe(true);
    await untilWaitShows(page);
  };
  await open();
  expect(await moving()).toContain("loading-breathe");
  network.releaseAnswers();
  await untilLoaded(page);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await open();
  expect(await moving()).toEqual([]);
  expect(new Set(await opacities(page))).toEqual(new Set([1]));
  network.releaseAnswers();
});

test("프로젝트 지우기 대화상자는 내용이 떠도 크기가 그대로다", async ({ page, user, network }) => {
  await signIn(page, user);
  const { project } = await fill(page);

  await page.goto(project);
  await page.getByRole("button", { name: "결제 이전 메뉴" }).click();
  network.holdAnswersOnceAsked("projects:contents");
  await page.getByRole("menuitem", { name: "지우기" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.locator("[data-loading]")).toHaveCount(1);
  // Found by its role, so a screen reader hears it though the dialog hides what is behind.
  await expect(page.getByRole("status").filter({ hasText: "불러오는 중" })).toHaveCount(1);
  const before = (await dialog.boundingBox())!;
  network.releaseAnswers();
  await expect(dialog.getByRole("radiogroup")).toBeVisible();
  const after = (await dialog.boundingBox())!;
  expect(Math.abs(after.height - before.height)).toBeLessThan(2);
});

test("첨부와 앱을 켜는 화면은 회전 표시를 보이고, 그 자리가 움직이지 않는다", async ({ page, user, network }) => {
  await signIn(page, user);
  await openNewNote(page);
  await body(page).click();
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File(["내용"], "계약서.txt", { type: "text/plain" }));
    document
      .querySelector(".note-body")!
      .dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  const card = page.locator(".attachment-card");
  await expect(card).toContainText("계약서.txt");
  await expect(page.getByRole("status").filter({ hasText: "저장됨" })).toBeVisible();
  await forgetKept(page);
  network.holdAnswersOnceAsked("attachments:get");
  await page.reload();
  await expect(card.locator("[data-loading]")).toHaveCount(1);
  const waiting = (await card.boundingBox())!;
  network.releaseAnswers();
  await expect(card).toContainText("계약서.txt");
  expect((await card.boundingBox())!.height).toBeCloseTo(waiting.height, 0);

  await forgetKept(page);
  network.holdAnswers();
  await page.reload();
  await expect.poll(() => opacities(page)).toEqual([1]);
  const placeholder = page.locator("[data-loading]");
  const spinner = (await placeholder.boundingBox())!;
  await expect(page.getByText("서버의 답이 늦어지고 있습니다")).toBeVisible();
  expect(await placeholder.boundingBox()).toEqual(spinner);
  network.releaseAnswers();
  await expect(card).toContainText("계약서.txt");
});

for (const [view, below] of [
  ["list", "[class*='@container/row']"],
  ["board", "[class~='snap-start']"],
  ["graph", "[class~='@container/graph']"],
] as const) {
  test(`보관한 프로젝트도 불러온 뒤 내용이 움직이지 않는다: ${view}`, async ({ page, user, network }) => {
    await signIn(page, user);
    const create = async (path: string, args: object) => (await ask(page, "mutation", `${path}:create`, args)) as string;
    const projectId = await create("projects", { name: "이사" });
    // As much as the sidebar keeps room for. It does not name the archived 프로젝트.
    for (let day = 1; day <= 6; day++) {
      await ask(page, "mutation", "dailyNotes:open", { date: `2026-01-0${day}` });
    }
    for (const name of ["결제 이전", "여행", "공부"]) {
      await create("projects", { name });
    }
    const pack = await create("tasks", { title: "책 싸기", projectId });
    await ask(page, "mutation", "tasks:addBlocker", {
      taskId: pack,
      blockerId: await create("tasks", { title: "상자 사기", projectId }),
    });
    await ask(page, "mutation", "projects:setArchived", { projectId, archived: true });
    await page.evaluate(([key, value]) => localStorage.setItem(key!, value!), [`zk-note.project.view.${projectId}`, view]);
    await watchLoading(page);
    const content = page.locator(below).first();
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await forgetKept(page);
      network.holdAnswersOnceAsked("projects:get");
      await page.goto(`/projects/${projectId}`);
      await expect.poll(() => network.isHoldingAnswers).toBe(true);
      await untilWaitShows(page);
      const place = (await content.boundingBox())!;
      network.releaseAnswers();
      await expect(page.getByText("열린 태스크 2개")).toBeVisible();
      await untilLoaded(page);
      const { y, height } = (await content.boundingBox())!;
      expect.soft(Math.abs(y - place.y), `${width}px 자리`).toBeLessThan(2);
      expect.soft(Math.abs(height - place.height), `${width}px 높이`).toBeLessThan(ROW_SLACK);
      expect.soft(await shifts(page), `${width}px`).toEqual([]);
    }
  });
}
