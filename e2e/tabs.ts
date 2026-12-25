/** Getting around a narrow screen (DESIGN.md 「모바일 하단 탭」, 「모바일 계정 메뉴」). */

import type { Page } from "@playwright/test";

export const tabs = (page: Page) => page.getByRole("navigation", { name: "하단 탭" });
export const accountButton = (page: Page) => page.getByRole("button", { name: /^계정 메뉴/u });
export const accountMenu = (page: Page) => page.getByRole("dialog", { name: "계정" });
export const toNotes = (page: Page) => tabs(page).getByRole("link", { name: "노트" }).click();
