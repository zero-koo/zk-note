/** The app under a finger, at the sizes of a phone, a 갤럭시 Z Fold8 and an iPad 11" (DESIGN.md 「Layout › 터치」). */

import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { issueToken } from "./bot.ts";
import { drafts } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { expectNoFaults } from "./layout.ts";
import { untilLoaded } from "./layout-shift.ts";
import { ask, body, openNewNote, write } from "./notes.ts";
import { loginButton, signIn } from "./sign-in.ts";
import { accountButton, accountMenu, tabs, toNotes } from "./tabs.ts";

test.use({ hasTouch: true, isMobile: true });

const LONG = "2027년 상반기 결제 시스템 이전 계획과 남은 위험을 정리한 회의록 supercalifragilisticexpialidocious";

const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
const checkbox = (taskId: string, ...detail: object[]) => ({
  type: "taskItem",
  attrs: { taskId },
  content: [{ type: "paragraph" }, ...detail],
});

const plainCheckbox = (text: string, checked: boolean, ...rest: object[]) => ({
  type: "listItem",
  attrs: { checked },
  content: [paragraph(text), ...rest],
});

/** One of each thing the screens draw, with titles longer than a phone is wide. */
async function fill(page: Page) {
  const create = async (path: string, args: object) => (await ask(page, "mutation", `${path}:create`, args)) as string;
  const today = await page.evaluate(() => new Date().toLocaleDateString("sv"));
  const projectId = await create("projects", { name: "결제 이전" });
  const note = await create("notes", { title: LONG });
  const child = await create("tasks", { title: `하위 ${LONG}`, linkedNoteId: note });
  const next = await create("tasks", { title: "바로 아랫줄", linkedNoteId: note });
  const list = { type: "taskList", content: [checkbox(child), checkbox(next)] };
  const plain = {
    type: "bulletList",
    content: [
      plainCheckbox(LONG, false, { type: "bulletList", content: [plainCheckbox("안쪽", true)] }),
      plainCheckbox("아랫줄", true),
    ],
  };
  const detailed = await create("tasks", { title: "상세가 있는 것", detail: JSON.stringify([paragraph("상세")]) });
  const taskId = await create("tasks", {
    title: LONG,
    projectId,
    kind: "bug",
    dueDate: today,
    linkedNoteId: note,
    detail: JSON.stringify([paragraph("상세에 적은 글"), list, plain]),
  });
  await ask(page, "mutation", "tasks:addBlocker", { taskId, blockerId: child });
  await ask(page, "mutation", "criteria:add", { taskId, text: LONG });
  await ask(page, "mutation", "criteria:add", { taskId, text: "짧은 조건" });
  // A title narrower than a finger.
  await create("tasks", { title: "빵", projectId });
  await create("tasks", { title: "끝난 일", status: "done" });
  // Every status has its segment then, which together are wider than a phone.
  for (const status of ["draft", "in_progress", "in_review", "canceled"]) {
    await create("tasks", { title: `다른 상태의 일 ${status}`, status });
  }
  const gone = await create("notes", { title: "지운 노트" });
  await ask(page, "mutation", "notes:trash", { noteId: gone });

  const row = (type: string) => ({
    type: "tableRow",
    content: ["단계", "담당", "시작", "끝", "비용", "비고"].map((text) => ({ type, content: [paragraph(text)] })),
  });
  const content = [
    paragraph(`#여행/제주 #${"긴태그".repeat(20)}`),
    paragraph(`주소 https://example.com/${"path/".repeat(20)}`),
    {
      type: "taskList",
      content: [checkbox(taskId, paragraph("상세에 적은 글"), list, plain), checkbox(child), checkbox(next)],
    },
    plain,
    {
      type: "bulletList",
      content: [plainCheckbox("태스크가 딸린 것", false, { type: "taskList", content: [checkbox(detailed)] })],
    },
    { type: "table", content: [row("tableHeader"), row("tableCell")] },
    { type: "codeBlock", attrs: { language: "ts" }, content: [{ type: "text", text: "가나다 abc ".repeat(20) }] },
    ...Array.from({ length: 20 }, (_, i) => paragraph(`문단 ${i + 1}`)),
  ];
  const { version } = (await ask(page, "query", "notes:getBody", { noteId: note })) as { version: number };
  await ask(page, "mutation", "notes:saveBody", {
    noteId: note,
    baseVersion: version,
    doc: JSON.stringify({ type: "doc", content }),
    saveKey: randomUUID(),
  });
  return { note: `/notes/${note}`, task: `/tasks/${taskId}`, project: `/projects/${projectId}`, today };
}

test("화면이 어느 폭에서도 옆으로 넘치지 않고, 손가락으로 누를 것은 44px 이상이다", async ({ page, user }) => {
  await signIn(page, user);
  const { note, task, project } = await fill(page);
  const screens = [
    [note, page.getByRole("columnheader", { name: "비고" })],
    ["/notes", page.getByRole("main").getByRole("link", { name: LONG })],
    ["/tasks", page.getByRole("checkbox", { name: LONG, exact: true })],
    [task, page.getByRole("list", { name: "완료 조건" }).getByText("짧은 조건")],
    [project, page.getByRole("checkbox", { name: LONG, exact: true })],
    ["/projects", page.getByRole("main").getByRole("link", { name: /결제 이전/u })],
    ["/calendar", page.locator("[data-date]").first()],
    ["/tags?tag=여행", page.getByRole("main").getByRole("link", { name: LONG })],
    ["/settings", page.getByLabel("토큰 이름")],
    ["/notes/trash", page.getByRole("link", { name: "지운 노트" })],
  ] as const;
  for (const [path, shown] of screens) {
    await page.goto(path);
    await expect(shown).toBeVisible();
    await untilLoaded(page);
    await expectNoFaults(page, path);
  }
});

test("발급한 토큰의 폐기 버튼은 위아래로 떨어져 보이고, 누르는 자리는 44px 이상이다", async ({ page, user }) => {
  await signIn(page, user);
  await issueToken(page, "워커", false);
  await issueToken(page, "제로", true);
  await page.goto("/settings");
  const tokens = page.getByRole("list", { name: "발급한 토큰" });
  const buttons = tokens.getByRole("button", { name: /토큰 폐기$/u });
  await expect(buttons).toHaveCount(2);
  await untilLoaded(page);
  await expectNoFaults(page, "발급한 토큰");

  const list = (await tokens.boundingBox())!;
  const upper = (await buttons.first().boundingBox())!;
  const lower = (await buttons.last().boundingBox())!;
  const gaps = [upper.y - list.y, lower.y - (upper.y + upper.height), list.y + list.height - (lower.y + lower.height)];
  expect(Math.min(...gaps)).toBeGreaterThanOrEqual(8);
});

test("태스크 줄에서 제목을 고치는 칸도 표시들에 밀려 44px 보다 좁아지지 않는다", async ({ page, user }) => {
  await signIn(page, user);
  const { project } = await fill(page);
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto(project);
  await page.getByRole("main").getByRole("button", { name: LONG, exact: true }).tap();
  await expect(page.getByLabel("태스크 제목")).toBeFocused();
  await expectNoFaults(page, "제목을 고치는 줄", [
    [360, 780],
    [390, 844],
  ]);
});

test("시트와 메뉴도 어느 폭에서나 화면 안에 있고 44px 이상이다", async ({ page, user }) => {
  await signIn(page, user);
  const { note, today } = await fill(page);
  const phone = [
    [360, 780],
    [476, 751],
    [704, 933],
  ] as const;
  const any = [
    [360, 780],
    [844, 390],
    [1194, 834],
  ] as const;

  await page.goto(note);
  for (const [width, height] of phone) {
    await page.setViewportSize({ width, height });
    await accountButton(page).tap();
    await expect(accountMenu(page)).toBeVisible();
    await expectNoFaults(page, "계정 메뉴", [[width, height]]);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await toNotes(page);
    await page.getByRole("button", { name: `${LONG} 메뉴` }).tap();
    await expect(page.getByRole("menuitem", { name: "이름 변경" })).toBeVisible();
    await expectNoFaults(page, "노트 메뉴", [[width, height]]);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
  }
  for (const [width, height] of any) {
    await page.setViewportSize({ width, height });
    await page.getByRole("button", { name: "검색 열기" }).tap();
    await expect(page.getByRole("option").first()).toBeVisible();
    await expectNoFaults(page, "검색", [[width, height]]);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  await page.goto("/calendar");
  for (const [width, height] of any) {
    await page.setViewportSize({ width, height });
    await page.locator(`[data-date="${today}"]`).tap();
    await expect(page.getByLabel(/^새 태스크 · /u)).toBeVisible();
    await expectNoFaults(page, "그날의 시트", [[width, height]]);
    await page.keyboard.press("Escape");
    await expect(page.getByLabel(/^새 태스크 · /u)).toHaveCount(0);
  }
});

test("확인할 것도 어느 폭에서나 화면 안에 있고 44px 이상이다", async ({ page, user }) => {
  await signIn(page, user);
  const taskId = await ask(page, "mutation", "tasks:create", { title: LONG });
  // What an older app left without a word of what it wrote over is asked about.
  await drafts(page, [{ key: `task-${taskId}`, value: { kind: "task", taskId, title: "옛 앱의 제목" } }]);
  await page.reload();
  const open = page.getByRole("button", { name: /^확인할 것/u });
  await expect(open).toBeVisible();
  await page.setViewportSize({ width: 360, height: 780 });
  const account = page.getByRole("button", { name: "계정 메뉴, 확인할 것 1개" });
  await expect(account.getByTestId("to-check-dot")).toBeVisible();
  await account.tap();
  await expectNoFaults(page, "확인할 것 줄", [[360, 780]]);
  await open.tap();
  await expect(page.getByRole("list", { name: "확인할 것" })).toBeVisible();
  await expectNoFaults(page, "확인할 것", [[360, 780]]);
  // Unfolding closes what the account menu opened; the sidebar opens it there.
  await page.setViewportSize({ width: 844, height: 390 });
  await open.tap();
  await expect(page.getByRole("list", { name: "확인할 것" })).toBeVisible();
  await expectNoFaults(page, "확인할 것", [
    [844, 390],
    [1194, 834],
  ]);
});

test("로그인 화면도 어느 폭에서나 44px 이상이다", async ({ page, network }) => {
  await page.goto("/");
  await expect(loginButton(page)).toBeVisible();
  await expectNoFaults(page, "로그인");
  network.holdAnswers();
  await page.route("**/api/action", () => {});
  await loginButton(page).tap();
  await expect(page.getByRole("button", { name: "취소" })).toBeVisible();
  await expectNoFaults(page, "로그인 중", [
    [360, 780],
    [1194, 834],
  ]);
});

test("붙어 있는 체크박스는 그림의 끝을 눌러도 옆 줄이 체크되지 않는다", async ({ page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  await body(page).tap();
  await page.keyboard.type("[ ] 윗줄\n아랫줄\n\n( ) 윗줄\n아랫줄");
  for (const kind of ["li[data-task-id]", "li[data-check]"]) {
    const boxes = body(page).locator(`${kind} input`);
    await expect(boxes).toHaveCount(2);
    const [upper, lower] = await boxes.evaluateAll((all) =>
      all.map((box) => {
        const { x, y, width, height } = box.getBoundingClientRect();
        return { x: x + width / 2, top: y + 1, bottom: y + height - 1 };
      }),
    );
    await page.touchscreen.tap(upper.x, upper.bottom);
    await expect(boxes.first()).toBeChecked();
    await expect(boxes.last()).not.toBeChecked();
    await page.touchscreen.tap(lower.x, lower.top);
    await expect(boxes.last()).toBeChecked();
    await expect(boxes.first()).toBeChecked();
  }
});

test("체크박스는 그림 둘레를 눌러도 체크되고, 노트는 목록의 메뉴로 이름을 바꾼다", async ({ page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  await body(page).tap();
  await page.keyboard.type("[ ] 장보기");
  const line = body(page).locator("li[data-task-id]");
  await expect(line).toHaveCount(1);
  const box = (await line.locator("input").boundingBox())!;
  await page.touchscreen.tap(box.x - 12, box.y - 6);
  await expect(line.locator("input")).toBeChecked();
  // The first letter still takes the caret.
  const text = (await line.locator("p").boundingBox())!;
  await page.touchscreen.tap(text.x + 3, text.y + text.height / 2);
  await expect(line.locator("input")).toBeChecked();

  await page.getByRole("button", { name: "제목 없음 메뉴" }).tap();
  await page.getByRole("menuitem", { name: "이름 변경" }).tap();
  await expect(page.getByLabel("새 이름")).toBeFocused();
  await page.keyboard.type("개인");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("link", { name: "개인", exact: true })).toBeVisible();
});

/** Whether the caret is on the part of the screen the 노트 scrolls in. */
const showsCaret = (page: Page) =>
  body(page).evaluate((editor) => {
    const { focusNode, focusOffset } = getSelection()!;
    const caret = document.createRange();
    caret.setStart(focusNode!, focusOffset);
    const line = caret.getClientRects()[0] ?? (focusNode as Element).getBoundingClientRect();
    let scroller = editor.parentElement!;
    while (!/auto|scroll/u.test(getComputedStyle(scroller).overflowY)) {
      scroller = scroller.parentElement!;
    }
    const { top, bottom } = scroller.getBoundingClientRect();
    return line.top >= top && line.bottom <= Math.min(bottom, innerHeight);
  });

test("쓰는 중에 돌리거나 펼치거나 키보드가 올라와도 쓰던 자리에서 이어진다", async ({ page, user }) => {
  await signIn(page, user);
  await page.setViewportSize({ width: 416, height: 657 });
  await toNotes(page);
  await openNewNote(page);
  await body(page).tap();
  for (let i = 1; i <= 25; i++) {
    await page.keyboard.type(`문단 ${i}\n`);
  }
  await page.keyboard.type("돌리기 전");
  const typed = ["돌리기 전"];
  for (const [width, height] of [
    [657, 416],
    [704, 933],
    [933, 704],
    [933, 380],
    [476, 751],
    [476, 400],
  ]) {
    await page.setViewportSize({ width, height });
    await expect(tabs(page)).toHaveCount(width <= 760 ? 1 : 0);
    await expect(body(page)).toBeFocused();
    typed.push(` ${width}x${height}`);
    await page.keyboard.type(typed.at(-1)!);
    await expect(body(page).locator("p").last()).toHaveText(typed.join(""));
    await expect.poll(() => showsCaret(page), `${width}x${height}`).toBe(true);
  }
  // What sits at the foot stays above the keyboard: Android makes the page shorter for it.
  await expect(tabs(page)).toBeInViewport({ ratio: 1 });

  await write(page, "\n앞에 글이 조금 있는 줄 [[");
  const list = page.getByRole("listbox", { name: "링크할 노트" });
  await expect(list).toBeInViewport({ ratio: 1 });
});

for (const isOld of [false, true]) {
  test(`돌려서 좁아지면 긴 태스크 제목이 늘어나 다 보인다${isOld ? " (field-sizing 이 없는 브라우저)" : ""}`, async ({
    page,
    user,
  }) => {
    if (isOld) {
      await page.addInitScript(() => {
        CSS.supports = () => false;
        addEventListener("DOMContentLoaded", () => {
          document.head.append(
            Object.assign(document.createElement("style"), { textContent: "textarea { field-sizing: fixed !important }" }),
          );
        });
      });
    }
    await signIn(page, user);
    const taskId = await ask(page, "mutation", "tasks:create", { title: LONG });
    await page.setViewportSize({ width: 1194, height: 834 });
    await page.goto(`/tasks/${taskId}`);
    const title = page.getByLabel("태스크 제목");
    await expect(title).toHaveValue(LONG);
    const height = () => title.evaluate((el) => el.clientHeight);
    const wide = await height();
    await page.setViewportSize({ width: 360, height: 780 });
    await expect.poll(height).toBeGreaterThan(wide);
    expect(await title.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 1194, height: 834 });
    await expect.poll(height).toBe(wide);
  });
}

test("누를 것이 노치와 홈 표시줄 밑에 들어가지 않는다", async ({ page, user }) => {
  await signIn(page, user);
  const insets = { top: 24, left: 47, right: 47, bottom: 21 };
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets });

  const hidden = async (selector: string) => {
    await expect(page.locator(selector).first()).toBeVisible();
    return page.locator(selector).evaluateAll(
      (els, covered) =>
        els
          .filter((el) => el.checkVisibility())
          .filter((el) => {
            const { left, right, top, bottom } = el.getBoundingClientRect();
            return (
              left < covered.left ||
              right > innerWidth - covered.right ||
              top < covered.top ||
              bottom > innerHeight - covered.bottom
            );
          })
          .map((el) => el.getAttribute("aria-label") ?? el.textContent),
      insets,
    );
  };

  await page.setViewportSize({ width: 744, height: 390 });
  await expect(tabs(page)).toBeVisible();
  await expect.poll(() => hidden("header button, nav[aria-label='하단 탭'] > *")).toEqual([]);
  await accountButton(page).tap();
  await page.getByRole("button", { name: "로그아웃" }).scrollIntoViewIfNeeded();
  await expect.poll(() => hidden("[data-slot=drawer-content] button")).toEqual([]);
  await page.keyboard.press("Escape");

  await page.setViewportSize({ width: 844, height: 390 });
  await expect
    .poll(() => hidden("header button, aside nav[aria-label='주요 화면'] a, [data-testid=account-row]"))
    .toEqual([]);
  await page.goto("/calendar");
  await page.locator("[data-date]").first().tap();
  await page.getByLabel(/^새 태스크 · /u).scrollIntoViewIfNeeded();
  await expect.poll(() => hidden("[data-slot=drawer-content] :is(button, label)")).toEqual([]);
});
