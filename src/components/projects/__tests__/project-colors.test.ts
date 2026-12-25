// @vitest-environment node
/**
 * Every 프로젝트 color, and the gray of one without, can be told from what is
 * behind it, and what is written in 글자 색 or on 음영 can be read, light and
 * dark (DESIGN.md 「프로젝트 색」, 「글자 색과 음영」).
 */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { PROJECT_COLORS } from "../../../../convex/projectColors.ts";

const css = readFileSync("src/styles/globals.css", "utf8");

/** A token's light and dark value. */
function token(name: string): string[] {
  const found = new RegExp(`--color-${name}: light-dark\\((#\\w{6}), (#\\w{6})\\)`, "u").exec(css);
  if (found === null) {
    throw new Error(`No token ${name}`);
  }
  return found.slice(1);
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const c = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (light + 0.05) / (dark + 0.05);
}

const BEHIND = ["canvas", "sidebar", "surface", "hover", "selected"].map(token);

/** WCAG 1.4.11, for what is not text. */
it.each(["subtle", ...PROJECT_COLORS.map((color) => `project-${color}`)])("%s stands out 3:1 on every surface", (color) => {
  token(color).forEach((value, theme) => {
    for (const surface of BEHIND) {
      expect(contrast(value, surface[theme])).toBeGreaterThanOrEqual(3);
    }
  });
});

const WASHES = PROJECT_COLORS.map((color) => token(`wash-${color}`));

/** WCAG 1.4.3, for text. */
it.each(PROJECT_COLORS)("text in %s reads 4.5:1 on every surface and 음영", (color) => {
  token(`ink-${color}`).forEach((value, theme) => {
    for (const surface of [...BEHIND, ...WASHES]) {
      expect(contrast(value, surface[theme])).toBeGreaterThanOrEqual(4.5);
    }
  });
});

it.each(["foreground", "muted", "accent-fg"])("%s text reads 4.5:1 on every 음영", (name) => {
  token(name).forEach((value, theme) => {
    for (const wash of WASHES) {
      expect(contrast(value, wash[theme])).toBeGreaterThanOrEqual(4.5);
    }
  });
});
