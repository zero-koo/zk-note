/** ⌘K finds a 태스크 by what is only in its 상세 or 완료 조건 (zk-note#169). */

import { expect } from "@playwright/test";
import { test } from "./fixtures.ts";
import { ask, untilWritable } from "./notes.ts";
import { signIn } from "./sign-in.ts";

test("⌘K 가 상세에 방금 쓴 말로 태스크를 찾고, 그 앞뒤를 보이고, 제목이 맞은 것을 먼저 둔다", async ({ page, user }) => {
  await signIn(page, user);
  await ask(page, "mutation", "tasks:create", { title: "바다코끼리 그림 그리기" });
  const taskId = await ask(page, "mutation", "tasks:create", { title: "나들이 준비" });
  await ask(page, "mutation", "criteria:add", { taskId, text: "도시락을 쌌다" });

  await page.goto(`/tasks/${taskId}`);
  const detail = page.getByLabel(/ 상세$/u);
  await untilWritable(page, detail);
  await detail.click();
  await page.keyboard.type("수족관에서 바다코끼리를 본다");

  await page.keyboard.press("ControlOrMeta+k");
  const search = page.getByRole("combobox", { name: "검색어" });
  await search.fill("바다코끼");
  const options = page.getByRole("group", { name: "태스크" }).getByRole("option");
  await expect(options).toHaveText(["바다코끼리 그림 그리기", /^나들이 준비수족관에서 바다코끼리를 본다/u]);
  await expect(options.last().locator("mark")).toHaveText(["바다코끼"]);

  await search.fill("도시락");
  await expect(options).toHaveText([/^나들이 준비.*도시락을 쌌다$/u]);
  await options.click();
  await expect(page.getByLabel("태스크 제목")).toHaveValue("나들이 준비");
});
