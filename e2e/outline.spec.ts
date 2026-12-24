/** The outline in the right panel, of the headings written in the body (zk-note#81). */

import { expect, test } from "./fixtures";
import { body, openNewNote, write } from "./notes";
import { signIn } from "./sign-in";

test("본문에 쓴 큰 제목이 아웃라인에 나오고, 누르면 그 자리로 가 표시된다", async ({ page, user }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await signIn(page, user);
  await openNewNote(page);
  const panel = page.getByRole("complementary").filter({ hasText: "아웃라인" });
  await expect(panel.getByText("본문에 제목이 없습니다")).toBeVisible();

  await write(page, "# 여행");
  const lines = async (count: number) => {
    for (let i = 0; i < count; i++) await page.keyboard.press("Enter");
  };
  await lines(20);
  await page.keyboard.type("## 짐");
  await lines(20);
  await page.keyboard.type("# 예산");
  await lines(20);

  const outline = panel.getByRole("list", { name: "아웃라인" });
  await expect(outline.getByRole("button")).toHaveText(["여행", "짐", "예산"]);
  const current = outline.locator("[aria-current=location]");
  for (const name of ["여행", "예산", "짐"]) {
    await outline.getByRole("button", { name }).click();
    await expect(body(page).getByRole("heading", { name })).toBeInViewport({ ratio: 1 });
    await expect(current).toHaveText(name);
  }
});
