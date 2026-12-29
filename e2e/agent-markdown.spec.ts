/** Markdown an agent writes through MCP, as the app shows it (ADR-0035). */

import type { Locator } from "@playwright/test";
import { expect } from "@playwright/test";
import { callTool, issueToken } from "./bot.ts";
import { test } from "./fixtures.ts";
import { body } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const MARKDOWN = `# 배포 준비

**순서**를 지키고 *급하면* \`pnpm test\` 만 [문서](https://example.com/guide)대로 돌립니다.

## 할 일

- 서버
  - 함수 배포
- [ ] 백업 확인
- [x] 공지

1. 끄기
2. 켜기

> 금요일에는 배포하지 않습니다.

\`\`\`ts
const isReady = true;
\`\`\`

| 이름 | 상태 |
| --- | --- |
| 서버 | **완료** |

---

끝`;

/** The blocks and marks shown, by tag and text, without the empty last line only a 노트 has. */
const outline = (editor: Locator) =>
  editor
    .locator("h1, h2, p, strong, em, code, a, ul, ol, li, blockquote, pre, table, th, td, hr")
    .evaluateAll((all) => all.map((element) => `${element.tagName} ${element.textContent}`).filter((line) => line !== "P "));

// `network` first: it must be there before the browser opens the app.
test.beforeEach(({ network: _, page, user }) => signIn(page, user));

test("봇이 쓴 마크다운은 상세와 노트에서 같은 서식으로 보이고 태스크를 만들지 않는다", async ({ page }) => {
  const token = await issueToken(page, "제로", true);
  const { id: task } = await callTool<{ id: string }>(token, "create_task", { title: "배포", detail: MARKDOWN });
  const { note } = await callTool<{ note: string }>(token, "create_note", { title: "배포", lines: [{ text: MARKDOWN }] });

  await page.goto(`/notes/${note}`);
  await expect(body(page).getByRole("table")).toBeVisible();
  const inNote = await outline(body(page));
  await page.goto(`/tasks/${task}`);
  const detail = page.getByLabel("배포 상세");
  await expect(detail.getByRole("table")).toBeVisible();

  await expect(detail.getByRole("heading", { name: "할 일" })).toBeVisible();
  await expect(detail.getByRole("link", { name: "문서" })).toHaveAttribute("href", "https://example.com/guide");
  await expect(detail.getByRole("checkbox")).toHaveCount(2);
  await expect(detail.getByRole("checkbox").last()).toBeChecked();
  expect(await outline(detail)).toEqual(inNote);

  const { detail: read, children } = await callTool<{ detail: string; children: unknown[] }>(token, "get_task", { task });
  expect(read).toBe(MARKDOWN);
  expect(children).toEqual([]);
  const { tasks } = await callTool<{ tasks: { id: string }[] }>(token, "find_tasks", { includeClosed: true });
  expect(tasks.map(({ id }) => id)).toEqual([task]);
});

test("상세의 슬래시 메뉴로 표를 넣는다", async ({ page }) => {
  const token = await issueToken(page, "제로", false);
  const { id: task } = await callTool<{ id: string }>(token, "create_task", { title: "배포" });
  await page.goto(`/tasks/${task}`);
  const detail = page.getByLabel("배포 상세");
  await expect(detail).toHaveAttribute("contenteditable", "true");
  await detail.click();
  await page.keyboard.type("/");
  await expect(page.getByRole("option")).toHaveText([
    /^체크박스/u,
    /^제목 1/u,
    /^제목 2/u,
    /^제목 3/u,
    /^글머리 목록/u,
    /^번호 목록/u,
    /^인용/u,
    /^코드블록/u,
    /^표/u,
    /^구분선/u,
    /^이모지/u,
  ]);
  await page.keyboard.type("표");
  await page.keyboard.press("Enter");
  await expect(detail.getByRole("table")).toBeVisible();
});
