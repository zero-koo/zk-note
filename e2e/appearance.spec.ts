/** The theme (ADR-0037), fonts, text size and line height (ADR-0033) chosen in 설정, on the app as deployed: which files are asked for matters here. */

import type { BrowserContext, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { untilKept } from "./device-cache.ts";
import { test as base } from "./fixtures.ts";
import { Host, untilInstalled } from "./host.ts";
import { expectNoFaults } from "./layout.ts";
import { untilSeen } from "./layout-shift.ts";
import { ask, body, noteId, openNewNote, saveElsewhere } from "./notes.ts";
import { loginButton, logOut, signIn } from "./sign-in.ts";

const test = base.extend<{ host: Host }>({
  host: async ({}, use) => {
    const host = await Host.start();
    await use(host);
    await host.stop();
  },
  baseURL: async ({ host }, use) => use(host.url),
});

/** 설정, with the fonts for text or for code laid out to choose from. */
async function openFonts(page: Page, list: "글꼴" | "코드 글꼴" = "글꼴"): Promise<void> {
  await page.goto("/settings");
  await page.getByRole("button", { name: new RegExp(`^${list}`, "u") }).click();
}
const fontRadio = (page: Page, name: string) => page.getByRole("radio", { name });
const fontFilesAsked = (host: Host) =>
  host.requests.filter((path) => /(?:gowun-dodum|noto-serif-kr|pen|d2coding)-(?:common|rest|whole)/u.test(path));
const keptFonts = (page: Page) =>
  page.evaluate(async () => {
    const files: string[] = [];
    for (const name of await caches.keys()) {
      for (const { url } of await (await caches.open(name)).keys()) {
        const font = /\/(?<name>(?:gowun-dodum|noto-serif-kr|pen|d2coding)-(?:common|rest|whole))/u.exec(url)?.groups;
        if (font) {
          files.push(font.name);
        }
      }
    }
    return files.sort();
  });
/** The font the browser draws `selector` with, by the name in its file. None if the editor draws it anew meanwhile: ask with `poll`. */
const drawnWith = async (page: Page, selector: string) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root } = await cdp.send("DOM.getDocument");
  const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector });
  const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId }).catch((error: Error) => {
    if (error.message.includes("Could not find node")) {
      return { fonts: [] };
    }
    throw error;
  });
  await cdp.detach();
  return fonts.map(({ familyName }) => familyName);
};

test("고른 글꼴이 앱 전체에 바로 입혀지고, 코드블록은 그대로이며, 다시 켜도 남는다", async ({ page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  await body(page).click();
  await page.keyboard.type("본문 글자");
  await page.keyboard.press("Enter");
  await page.keyboard.type("```");
  await page.keyboard.press("Enter");
  await page.keyboard.type("const code = 1;");
  await expect(body(page).locator("pre")).toContainText("const code");
  await expect(page.getByRole("status").and(page.getByText("저장됨", { exact: true }))).toBeVisible();
  const note = page.url();

  await openFonts(page);
  await expect(fontRadio(page, "Pretendard")).toBeChecked();
  await fontRadio(page, "고운 돋움").check();
  await expect.poll(() => drawnWith(page, "main h1")).toEqual(["Gowun Dodum"]);

  await page.goto(note);
  await expect(body(page)).toContainText("본문 글자");
  await expect.poll(() => drawnWith(page, ".note-body p")).toEqual(["Gowun Dodum"]);
  await expect.poll(async () => (await drawnWith(page, ".note-body pre code")).join()).toContain("JetBrains Mono");

  await openFonts(page);
  await expect(fontRadio(page, "고운 돋움")).toBeChecked();
  await fontRadio(page, "Pretendard").check();
  await expect.poll(async () => (await drawnWith(page, "main h1")).join()).toContain("Pretendard");
  await openFonts(page);
  await expect(fontRadio(page, "Pretendard")).toBeChecked();
});

test("고른 글꼴만 받아 두고, 네트워크가 없어도 그 글꼴로 켜진다", async ({ host, context, page, user, network }) => {
  await signIn(page, user);
  await untilInstalled(page);
  await openFonts(page);
  await expect(fontRadio(page, "Pretendard")).toBeChecked();
  for (const [name, font] of [
    ["고운 돋움", /^Gowun Dodum/u],
    ["Noto Serif KR (명조)", /^Noto Serif KR/u],
    ["손글씨 펜", /^ZK Pen/u],
  ] as const) {
    const sample = `label:has([aria-label="${name}"]) [style*=font-family]`;
    await expect.poll(() => drawnWith(page, sample)).toEqual([expect.stringMatching(font)]);
  }
  await page.getByRole("button", { name: /^코드 글꼴/u }).click();
  const codeSample = 'label:has([aria-label="D2Coding"]) [style*=font-family]';
  await expect.poll(() => drawnWith(page, codeSample)).toEqual(["ZK Code Preview"]);
  expect(fontFilesAsked(host)).toEqual([]);
  expect(await keptFonts(page)).toEqual([]);

  await fontRadio(page, "고운 돋움").check();
  await expect.poll(() => keptFonts(page)).toEqual(["gowun-dodum-common", "gowun-dodum-rest"]);
  await fontRadio(page, "Noto Serif KR").check();
  await expect.poll(() => keptFonts(page)).toEqual(["noto-serif-kr-common", "noto-serif-kr-rest"]);
  await fontRadio(page, "D2Coding").check();
  await expect.poll(() => keptFonts(page)).toEqual(["d2coding-whole", "noto-serif-kr-common", "noto-serif-kr-rest"]);
  await fontRadio(page, "손글씨 펜").check();
  await expect.poll(() => keptFonts(page)).toEqual(["d2coding-whole", "pen-common", "pen-rest"]);

  await untilKept(page, "auth:currentUser", user.name);
  await page.close();
  await network.goOffline();
  const reopened = await context.newPage();
  await reopened.goto("/settings");
  await expect(reopened.getByRole("heading", { name: "설정" })).toBeVisible();
  await reopened.locator("main h1").evaluate((title) => {
    title.textContent = "설정 뷁";
  });
  await expect.poll(() => drawnWith(reopened, "main h1")).toEqual(["ZK Pen"]);
  await expect.poll(() => drawnWith(reopened, "main p code")).toEqual(["D2Coding"]);
});

test.describe("글꼴을 읽는 데 시간이 걸려도", () => {
  // The files then come through `route`, which can be slow.
  test.use({ serviceWorkers: "block" });

  test("켤 때 다른 글꼴이 먼저 보이지 않는다", async ({ page, user }) => {
    await signIn(page, user);
    await openFonts(page);
    await fontRadio(page, "Noto Serif KR").check();
    await expect.poll(() => drawnWith(page, "main h1")).toEqual([expect.stringMatching(/^Noto Serif KR/u)]);
    await page.route(/noto-serif-kr-common/u, async (route) => {
      await new Promise((passed) => setTimeout(passed, 400));
      await route.continue();
    });

    await page.addInitScript(() => {
      const seen = { frames: 0, wrong: 0 };
      Object.assign(globalThis.window, { seen });
      const look = () => {
        const app = document.querySelector("#app-root");
        if (app?.textContent && app.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
          seen.frames += 1;
          const isThere = [...document.fonts].some(
            ({ family, status }) => family.replaceAll('"', "") === "Noto Serif KR" && status === "loaded",
          );
          if (!(isThere && getComputedStyle(document.body).fontFamily.startsWith('"Noto Serif KR"'))) {
            seen.wrong += 1;
          }
        }
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    for (let i = 0; i < 3; i++) {
      await page.reload();
      await expect(page.getByRole("heading", { name: "설정" })).toBeVisible();
      const seen = () =>
        page.evaluate(() => (globalThis.window as unknown as { seen: { frames: number; wrong: number } }).seen);
      await expect.poll(async () => (await seen()).frames).toBeGreaterThan(0);
      expect((await seen()).wrong).toBe(0);
    }
  });
});

test("글꼴을 받지 못하면 알리고 쓰던 글꼴로 남는다", async ({ page, user, network }) => {
  await signIn(page, user);
  await untilInstalled(page);
  await openFonts(page);
  await expect(fontRadio(page, "Pretendard")).toBeChecked();
  await network.goOffline();
  // Not the one of 마감 알림, which is there while the server has yet to answer.
  const alert = page.getByRole("alert").filter({ hasText: "「고운 돋움」 글꼴을 받지 못했습니다" });
  await fontRadio(page, "고운 돋움").click();
  await expect(alert).toBeVisible();
  await expect(fontRadio(page, "Pretendard")).toBeChecked();
  await expect(page.locator("body")).toHaveCSS("font-family", /^"Pretendard Variable"/u);

  await network.goOnline();
  await fontRadio(page, "고운 돋움").check();
  await expect(alert).toHaveCount(0);
  await expect.poll(() => drawnWith(page, "main h1")).toEqual(["Gowun Dodum"]);
});

test("글꼴을 바꿔도 화면의 줄이 밀리지 않는다", async ({ page, user }) => {
  await signIn(page, user);
  await openFonts(page);
  await expect(page.getByText("발급한 토큰이 없습니다.")).toBeVisible();
  const lines = () =>
    page.evaluate(() =>
      [...document.querySelectorAll("nav a, main h1, main h2, main h3, main label, main button")].map((el) => {
        const { top, height } = el.getBoundingClientRect();
        return [el.tagName, Math.round(top), Math.round(height)];
      }),
    );
  await page.evaluate(() => document.fonts.ready);
  const before = await lines();
  for (const name of ["고운 돋움", "Noto Serif KR", "손글씨 펜", "기기 기본 글꼴"]) {
    await fontRadio(page, name).check();
    const first =
      { "고운 돋움": '"Gowun Dodum"', "Noto Serif KR": '"Noto Serif KR"', "손글씨 펜": '"ZK Pen"' }[name] ?? "system-ui";
    await expect
      .poll(() => page.locator("body").evaluate((el) => getComputedStyle(el).fontFamily))
      .toMatch(new RegExp(`^${first}`, "u"));
    expect(await lines(), name).toEqual(before);
  }
});

/** A 노트 with a 태스크 and one in its detail, a 단순 체크박스, code in a line, a table, and a table drawn in a code block. */
async function openNoteOfAll(page: Page): Promise<void> {
  await openNewNote(page);
  const taskId = await ask(page, "mutation", "tasks:create", { title: "장보기" });
  const subtaskId = await ask(page, "mutation", "tasks:create", { title: "두부" });
  const text = (value: string, marks?: object[]) => ({ type: "text", text: value, ...(marks && { marks }) });
  const paragraph = (...content: object[]) => ({ type: "paragraph", content });
  const taskList = (id: unknown, ...detail: object[]) => ({
    type: "taskList",
    content: [{ type: "taskItem", attrs: { taskId: id }, content: [{ type: "paragraph" }, ...detail] }],
  });
  const cell = (type: string, value: string) => ({ type, content: [paragraph(text(value))] });
  await saveElsewhere(page, noteId(page), {
    type: "doc",
    content: [
      taskList(taskId, taskList(subtaskId)),
      { type: "bulletList", content: [{ type: "listItem", attrs: { checked: false }, content: [paragraph(text("우유"))] }] },
      paragraph(text("코드가 없는 줄")),
      paragraph(text("줄 속의 "), text("let 합계 = 0", [{ type: "code" }]), text(" 코드")),
      {
        type: "table",
        content: [
          { type: "tableRow", content: [cell("tableHeader", "단계"), cell("tableHeader", "값")] },
          { type: "tableRow", content: [cell("tableCell", "설계"), cell("tableCell", "30")] },
        ],
      },
      { type: "codeBlock", content: [text("| 이름 | 값   |\n|------|------|\n| abcd | 한글 |\n| 가나 | 12│→ |")] },
    ],
  });
  await expect(body(page).locator("table")).toBeVisible();
}

const inlineCode = ".note-body p code";
const columnsOf = (page: Page) =>
  body(page)
    .locator("pre code")
    .evaluate((code) => {
      const lines = [new Map<number, number>()];
      let at = 0;
      const texts = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
      for (let node = texts.nextNode(); node; node = texts.nextNode()) {
        for (const [i, char] of [...node.textContent!].entries()) {
          if (char === "\n") {
            lines.push(new Map());
            at = 0;
            continue;
          }
          const range = document.createRange();
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          if (char === "|") {
            lines.at(-1)!.set(at, range.getBoundingClientRect().left);
          }
          at += /[가-힣]/u.test(char) ? 2 : 1;
        }
      }
      return lines.map((line) => [...line]);
    });

test("D2Coding 은 인라인 코드와 코드블록에 입혀지고, 한글이 섞인 표의 세로줄이 맞으며, 줄이 높아지지 않는다", async ({
  page,
  user,
}) => {
  await signIn(page, user);
  await openNoteOfAll(page);
  const note = page.url();
  const heights = () =>
    body(page)
      .locator(":scope > p, :scope > pre")
      .evaluateAll((blocks) => blocks.map((block) => block.getBoundingClientRect().height));
  const before = await heights();
  expect(before[0]).toBe(before[1]);

  await openFonts(page, "코드 글꼴");
  await expect(fontRadio(page, "JetBrains Mono")).toBeChecked();
  await fontRadio(page, "D2Coding").check();
  await expect.poll(() => drawnWith(page, "main p code")).toEqual(["D2Coding"]);
  expect((await drawnWith(page, "main h1")).join()).toContain("Pretendard");

  await page.goto(note);
  await untilSeen(body(page).locator("table"));
  await expect.poll(() => drawnWith(page, inlineCode)).toEqual(["D2Coding"]);
  await expect.poll(() => drawnWith(page, ".note-body pre code")).toEqual(["D2Coding"]);
  expect(await heights()).toEqual(before);

  const [header, ...rows] = await columnsOf(page);
  expect(header.map(([at]) => at)).toEqual([0, 7, 14]);
  expect(rows).toHaveLength(3);
  for (const row of rows) {
    expect(row.map(([at]) => at)).toEqual([0, 7, 14]);
    for (const [i, [, left]] of row.entries()) {
      expect(Math.abs(left - header[i][1])).toBeLessThan(0.05);
    }
  }
});

test("글자 크기와 줄 간격은 노트 본문에만 적용되고, 체크박스와 접기 단추는 글자 줄의 가운데에 있으며, 다시 켜도 남는다", async ({
  page,
  user,
}) => {
  await signIn(page, user);
  await openNoteOfAll(page);
  const note = page.url();
  const measure = () =>
    body(page).evaluate((el) => {
      const middle = (part: Element) => part.getBoundingClientRect().top + part.getBoundingClientRect().height / 2;
      const task = el.querySelector("li[data-task-id]")!;
      const plain = el.querySelector(":scope > ul > li[data-check]")!;
      const detail = task.querySelector("li[data-task-id]")!;
      const line = task.querySelector("p")!;
      const code = el.querySelector("pre code")!;
      return {
        size: getComputedStyle(line).fontSize,
        line: line.getBoundingClientRect().height,
        cell: el.querySelector("td p")!.getBoundingClientRect().height,
        code: Number.parseFloat(getComputedStyle(code).lineHeight),
        off: [
          middle(task.querySelector("input")!) - middle(line),
          middle(task.querySelector(".task-fold")!) - middle(line),
          middle(plain.querySelector("input")!) - middle(plain.querySelector("p")!),
          middle(detail.querySelector("input")!) - middle(detail.querySelector("p")!),
        ],
        menu: document.querySelector("nav a")!.getBoundingClientRect().height,
      };
    });
  const normal = await measure();
  expect(normal).toMatchObject({ size: "15px", line: 25.5, code: 21.45 });
  // A little below the middle, where 한글 has its weight.
  for (const off of normal.off) {
    expect(Math.abs(off)).toBeLessThan(1.5);
  }

  for (const [size, px] of [
    ["보통", 15],
    ["크게", 17],
    ["아주 크게", 19],
  ] as const) {
    for (const [spacing, times] of [
      ["좁게", 1.5],
      ["보통", 1.7],
      ["넓게", 1.9],
    ] as const) {
      await page.goto("/settings");
      await page.getByRole("group", { name: "글자 크기" }).getByRole("button", { name: size, exact: true }).click();
      await page.getByRole("group", { name: "줄 간격" }).getByRole("button", { name: spacing }).click();
      await page.goto(note);
      await untilSeen(body(page).locator("table"));
      const now = await measure();
      const what = `${size}, ${spacing}`;
      expect(now.size, what).toBe(`${px}px`);
      expect(now.line, what).toBeCloseTo(px * times, 1);
      expect(now.cell, what).toBeCloseTo((14 / 15) * px * times, 1);
      expect(now.code, what).toBeCloseTo((13 / 15) * px * (times - 0.05), 1);
      for (const [i, off] of now.off.entries()) {
        expect(Math.abs(off - normal.off[i]), what).toBeLessThan(0.6);
      }
      expect(now.menu, what).toBe(normal.menu);
    }
  }
});

test.describe("손가락으로 누르는 화면에서", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("설정이 화면 안에 있고, 체크박스 줄은 34px 안팎이며 줄 간격을 따른다", async ({ page, user }) => {
    await signIn(page, user);
    await openNewNote(page);
    const note = page.url();
    await body(page).click();
    await page.keyboard.type("[ ] 하나\n둘\n\n( ) 셋\n넷");
    await expect(body(page).locator("li input")).toHaveCount(4);
    /** From one line to the next, of 태스크 and of 체크박스. */
    const apart = () =>
      body(page)
        .locator("li input")
        .evaluateAll((all) => {
          const tops = all.map((box) => box.getBoundingClientRect().top);
          return [tops[1] - tops[0], tops[3] - tops[2]];
        });
    for (const px of await apart()) {
      expect(Math.abs(px - 34)).toBeLessThan(1);
    }
    await expect(page.getByRole("banner").getByRole("status")).toHaveText("저장됨");

    await openFonts(page);
    await page.getByRole("button", { name: /^코드 글꼴/u }).click();
    await page.getByRole("group", { name: "줄 간격" }).getByRole("button", { name: "좁게" }).click();
    await expect(page.getByText("발급한 토큰이 없습니다.")).toBeVisible();
    await expectNoFaults(page, "펼친 설정");

    await page.goto(note);
    await expect(body(page).locator("li input")).toHaveCount(4);
    await untilSeen(body(page));
    for (const px of await apart()) {
      expect(Math.abs(px - 31)).toBeLessThan(1);
    }
  });
});

test("데스크톱 앱처럼 파일로 된 글꼴만 허용해도 모든 글꼴을 읽는다", async ({ page }) => {
  await page.route("/", async (route) => {
    const response = await route.fetch();
    // What the CSP in src-tauri/tauri.conf.json comes to for fonts.
    await route.fulfill({ response, headers: { ...response.headers(), "content-security-policy": "font-src 'self'" } });
  });
  await page.goto("/");
  const { read, refused } = await page.evaluate(async () => {
    const loaded: string[] = [];
    const failed: string[] = [];
    await Promise.all(
      [...document.fonts].map((face) => {
        const name = face.family.replaceAll('"', "");
        return face.load().then(
          () => loaded.push(name),
          () => failed.push(`${name} ${face.unicodeRange}`),
        );
      }),
    );
    return { read: loaded, refused: failed };
  });
  expect(refused).toEqual([]);
  expect(read).toContain("JetBrains Mono Variable");
});

const CANVAS = { light: "rgb(255, 255, 255)", dark: "rgb(23, 24, 28)" };
const BAR = { light: "#FFFFFF", dark: "#17181C" };
type Side = keyof typeof CANVAS;

const themeButton = (page: Page, name: string) =>
  page.getByRole("group", { name: "테마" }).getByRole("button", { name, exact: true });

/** The page, what the browser draws by itself, and the bar around it are all in `side`. */
async function expectTheme(page: Page, side: Side): Promise<void> {
  await expect(page.locator("body")).toHaveCSS("background-color", CANVAS[side]);
  const native = () =>
    page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement("input"));
      probe.style.all = "revert";
      const { backgroundColor } = getComputedStyle(probe);
      probe.remove();
      return backgroundColor === "rgb(255, 255, 255)" ? "light" : "dark";
    });
  expect(await native()).toBe(side);
  // The browser takes the first that fits.
  const bar = () =>
    page.evaluate(() => {
      const metas = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')];
      return metas.find(({ media }) => matchMedia(media).matches)?.content;
    });
  await expect.poll(bar).toBe(BAR[side]);
}

/** Counts the frames that show the page, and those not in `side`, of the pages opened after it. */
async function watchFrames(context: BrowserContext, side: Side): Promise<void> {
  await context.addInitScript((canvas) => {
    const frames = { seen: 0, wrong: 0 };
    Object.assign(globalThis.window, { frames });
    const look = () => {
      if (document.body) {
        frames.seen += 1;
        if (getComputedStyle(document.body).backgroundColor !== canvas) {
          frames.wrong += 1;
        }
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }, CANVAS[side]);
}
async function expectNoFlash(page: Page): Promise<void> {
  const frames = await page.evaluate(
    () => (globalThis.window as unknown as { frames: { seen: number; wrong: number } }).frames,
  );
  expect(frames.seen).toBeGreaterThan(0);
  expect(frames.wrong).toBe(0);
}

test("테마를 고르면 바로, 다른 탭에서도 바뀌고, 다시 켜도 남으며, 기기 설정은 기기를 따라 바뀐다", async ({
  page,
  context,
  user,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await signIn(page, user);
  await page.goto("/settings");
  await expect(themeButton(page, "기기 설정")).toHaveAttribute("aria-pressed", "true");
  await expectTheme(page, "light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expectTheme(page, "dark");

  const other = await context.newPage();
  await other.emulateMedia({ colorScheme: "dark" });
  await other.goto("/settings");
  await expectTheme(other, "dark");

  await themeButton(page, "라이트").click();
  await expectTheme(page, "light");
  await expectTheme(other, "light");
  await expect(themeButton(other, "라이트")).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(themeButton(page, "라이트")).toHaveAttribute("aria-pressed", "true");
  await expectTheme(page, "light");

  await themeButton(page, "다크").click();
  await page.emulateMedia({ colorScheme: "light" });
  await other.emulateMedia({ colorScheme: "light" });
  await expectTheme(page, "dark");
  await expectTheme(other, "dark");

  await themeButton(page, "기기 설정").click();
  await expectTheme(page, "light");
  await expectTheme(other, "light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expectTheme(page, "dark");
});

for (const [chosen, side, device] of [
  ["라이트", "light", "dark"],
  ["다크", "dark", "light"],
] as const) {
  test(`기기와 다른 ${chosen}를 골라도 로그인 화면부터 네트워크 없이 켤 때까지 다른 색이 보이지 않는다`, async ({
    page,
    context,
    user,
    network,
  }) => {
    await page.emulateMedia({ colorScheme: device });
    await signIn(page, user);
    await untilInstalled(page);
    await page.goto("/settings");
    await themeButton(page, chosen).click();
    await untilKept(page, "auth:currentUser", user.name);
    await watchFrames(context, side);
    await page.reload();
    await expect(page.getByRole("heading", { name: "설정" })).toBeVisible();
    await expectNoFlash(page);

    await network.goOffline();
    await page.reload();
    await expect(page.getByRole("heading", { name: "설정" })).toBeVisible();
    await expectTheme(page, side);
    await expectNoFlash(page);

    await network.goOnline();
    await logOut(page);
    await expect(loginButton(page)).toBeVisible();
    await page.reload();
    await expect(loginButton(page)).toBeVisible();
    await expectTheme(page, side);
    await expectNoFlash(page);
  });
}
