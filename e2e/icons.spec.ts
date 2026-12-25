import { expect } from "@playwright/test";
import { test } from "./fixtures.ts";

test("화면이 알려 주는 아이콘이 모두 그 크기의 그림이다", async ({ page }) => {
  await page.goto("/");
  const icons = await page.evaluate(() =>
    Promise.all(
      [...document.querySelectorAll<HTMLLinkElement>("link[rel=icon], link[rel=apple-touch-icon]")].map(async (link) => {
        const image = new Image();
        image.src = link.href;
        await image.decode();
        return { rel: link.rel, declared: `${link.sizes}`, actual: `${image.naturalWidth}x${image.naturalHeight}` };
      }),
    ),
  );

  expect(icons.map((icon) => `${icon.rel} ${icon.declared}`).sort()).toEqual([
    "apple-touch-icon 180x180",
    "icon 192x192",
    "icon 32x32",
    "icon any",
  ]);
  for (const icon of icons.filter(({ declared }) => declared !== "any")) {
    expect(icon.actual).toBe(icon.declared);
  }
});
