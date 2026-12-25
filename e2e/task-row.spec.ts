/** What a 태스크 row says, however little room its depth leaves (DESIGN.md 「태스크 목록 줄」). */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { test } from "./fixtures.ts";
import { expectNoFaults, SCREEN_SIZES } from "./layout.ts";
import { untilLoaded } from "./layout-shift.ts";
import { ask } from "./notes.ts";
import { signIn } from "./sign-in.ts";

/** What in a row is drawn over another thing in it or past its end, one line each. */
const rowFaults = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const found: string[] = [];
    for (const row of document.querySelectorAll("li[data-task-id]")) {
      const title = row.querySelector("[role=checkbox]")!.getAttribute("aria-label")!;
      const drawn = [...row.querySelectorAll(".group > button, .group > .contents > *, .group > .contents > div > *")]
        .filter((el) => !el.matches("div, .sr-only") && el.getBoundingClientRect().width > 0)
        .map((el) => ({ name: el.textContent || el.getAttribute("aria-label"), box: el.getBoundingClientRect() }));
      const chip = row.querySelector("a[href^='/notes/']")?.getBoundingClientRect().width ?? 0;
      if (chip > 200.5) {
        found.push(`${title}: the 노트 takes ${Math.round(chip)}`);
      }
      const isDeep = title.includes("아래") || title === "빵";
      for (const part of isDeep ? ["버그", "막힘", "완료 조건", "하위", "회의록"] : []) {
        if (!drawn.some(({ name }) => name?.includes(part))) {
          found.push(`${title}: no ${part}`);
        }
      }
      const end = row.getBoundingClientRect().right;
      for (const { name, box } of drawn) {
        if (box.right > end + 0.5) {
          found.push(`${title}: "${name}" is ${Math.round(box.right - end)} past the end`);
        }
      }
      for (const [i, a] of drawn.entries()) {
        for (const b of drawn.slice(i + 1)) {
          const x = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
          const y = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
          if (x > 0.5 && y > 0.5) {
            found.push(`${title}: "${a.name}" and "${b.name}" by ${Math.round(x)}x${Math.round(y)}`);
          }
        }
      }
    }
    return found;
  });

for (const device of ["터치", "마우스"]) {
  test.describe(device, () => {
    if (device === "터치") {
      test.use({ hasTouch: true, isMobile: true });
    }

    test("하위 태스크가 깊어도 줄의 제목, 표시, 출처 노트가 서로 겹치지 않는다", async ({ page, user }) => {
      await signIn(page, user);
      const create = async (path: string, args: object) => (await ask(page, "mutation", `${path}:create`, args)) as string;
      const projectId = await create("projects", { name: "결제 시스템 이전" });
      const linkedNoteId = await create("notes", { title: "상반기 이전 계획과 남은 위험을 정리한 회의록" });
      const blockerId = await create("tasks", { title: "먼저 할 일", projectId });
      let parentId: string | undefined;
      for (const title of ["맨 위", "한 단계 아래의 태스크", "빵", "세 단계 아래의 태스크", "더 깊은 태스크"]) {
        const taskId = await create("tasks", { title, projectId, linkedNoteId, kind: "bug", parentId });
        await ask(page, "mutation", "tasks:addBlocker", { taskId, blockerId });
        // Two digits each way is as wide as this marker gets.
        for (let i = 1; i <= 10; i++) {
          await ask(page, "mutation", "criteria:add", { taskId, text: `조건 ${i}` });
        }
        parentId = taskId;
      }

      for (const path of [`/projects/${projectId}`, "/tasks"]) {
        await page.goto(path);
        await expect(page.getByRole("checkbox", { name: "더 깊은 태스크" })).toBeVisible();
        await untilLoaded(page);
        for (const [width, height] of SCREEN_SIZES) {
          await page.setViewportSize({ width, height });
          await expect.poll(() => rowFaults(page), `${path} ${width}x${height}`).toEqual([]);
          if (device === "터치") {
            await expectNoFaults(page, path, [[width, height]]);
          }
        }

        const deepest = page.getByRole("main").getByRole("button", { name: "더 깊은 태스크", exact: true });
        await deepest.click();
        const field = page.getByLabel("태스크 제목");
        for (const [width, height] of SCREEN_SIZES) {
          await page.setViewportSize({ width, height });
          await expect.poll(async () => (await field.boundingBox())!.width, `${path} ${width}`).toBeGreaterThanOrEqual(44);
          await expect.poll(() => rowFaults(page), `${path} ${width}x${height}, 고치는 중`).toEqual([]);
        }
      }
    });
  });
}
