/** The font and text size chosen in 설정 (ADR-0033), on the app as deployed: which files are asked for matters here. */

import type { Page } from "@playwright/test";
import { untilKept } from "./device-cache";
import { expect, test as base } from "./fixtures";
import { Host, untilInstalled } from "./host";
import { body, openNewNote } from "./notes";
import { signIn } from "./sign-in";

const test = base.extend<{ host: Host }>({
  host: async ({}, use) => {
    const host = await Host.start();
    await use(host);
    await host.stop();
  },
  baseURL: async ({ host }, use) => use(host.url),
});

const fontRadio = (page: Page, name: string) => page.getByRole("radio", { name });
const fontFilesAsked = (host: Host) => host.requests.filter((path) => /(gowun-dodum|noto-serif-kr)-(common|rest)/.test(path));
const keptFonts = (page: Page) =>
  page.evaluate(async () => {
    const files: string[] = [];
    for (const name of await caches.keys()) {
      for (const { url } of await (await caches.open(name)).keys()) {
        const font = /\/((?:gowun-dodum|noto-serif-kr)-(?:common|rest))/.exec(url);
        if (font) files.push(font[1]);
      }
    }
    return files.sort();
  });
/** The font the browser draws `selector` with, by the name in its file. */
const drawnWith = async (page: Page, selector: string) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root } = await cdp.send("DOM.getDocument");
  const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector });
  const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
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
  const note = page.url();

  await page.goto("/settings");
  await expect(fontRadio(page, "Pretendard")).toBeChecked();
  await fontRadio(page, "고운 돋움").check();
  await expect.poll(() => drawnWith(page, "main h1")).toEqual(["Gowun Dodum"]);

  await page.goto(note);
  await expect(body(page)).toContainText("본문 글자");
  await expect.poll(() => drawnWith(page, ".note-body p")).toEqual(["Gowun Dodum"]);
  expect((await drawnWith(page, ".note-body pre code")).join()).toContain("JetBrains Mono");

  await page.goto("/settings");
  await expect(fontRadio(page, "고운 돋움")).toBeChecked();
  await fontRadio(page, "Pretendard").check();
  await expect.poll(async () => (await drawnWith(page, "main h1")).join()).toContain("Pretendard");
  await page.reload();
  await expect(fontRadio(page, "Pretendard")).toBeChecked();
});

test("고른 글꼴만 받아 두고, 네트워크가 없어도 그 글꼴로 켜진다", async ({ host, context, page, user, network }) => {
  await signIn(page, user);
  await untilInstalled(page);
  await page.goto("/settings");
  await expect(fontRadio(page, "Pretendard")).toBeChecked();
  for (const [name, font] of [
    ["고운 돋움", /^Gowun Dodum/],
    ["Noto Serif KR (명조)", /^Noto Serif KR/],
  ] as const) {
    const sample = `label:has([aria-label="${name}"]) [style*=font-family]`;
    await expect.poll(() => drawnWith(page, sample)).toEqual([expect.stringMatching(font)]);
  }
  expect(fontFilesAsked(host)).toEqual([]);
  expect(await keptFonts(page)).toEqual([]);

  await fontRadio(page, "고운 돋움").check();
  await expect.poll(() => keptFonts(page)).toEqual(["gowun-dodum-common", "gowun-dodum-rest"]);
  await fontRadio(page, "Noto Serif KR").check();
  await expect.poll(() => keptFonts(page)).toEqual(["noto-serif-kr-common", "noto-serif-kr-rest"]);

  await untilKept(page, "auth:currentUser", user.name);
  await page.close();
  await network.goOffline();
  const reopened = await context.newPage();
  await reopened.goto("/settings");
  await expect(reopened.getByRole("heading", { name: "설정" })).toBeVisible();
  await reopened.locator("main h1").evaluate((title) => void (title.textContent = "설정 뷁"));
  await expect.poll(() => drawnWith(reopened, "main h1")).toEqual([expect.stringMatching(/^Noto Serif KR/)]);
});

test.describe("글꼴을 읽는 데 시간이 걸려도", () => {
  // The files then come through `route`, which can be slow.
  test.use({ serviceWorkers: "block" });

  test("켤 때 다른 글꼴이 먼저 보이지 않는다", async ({ page, user }) => {
    await signIn(page, user);
    await page.goto("/settings");
    await fontRadio(page, "Noto Serif KR").check();
    await expect.poll(() => drawnWith(page, "main h1")).toEqual([expect.stringMatching(/^Noto Serif KR/)]);
    await page.route(/noto-serif-kr-common/, async (route) => {
      await new Promise((passed) => setTimeout(passed, 400));
      await route.continue();
    });

    await page.addInitScript(() => {
      const seen = { frames: 0, wrong: 0 };
      Object.assign(window, { seen });
      const look = () => {
        const app = document.querySelector("#app-root");
        if (app?.textContent && app.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
          seen.frames++;
          const isThere = [...document.fonts].some(
            ({ family, status }) => family.replaceAll('"', "") === "Noto Serif KR" && status === "loaded",
          );
          if (!isThere || !getComputedStyle(document.body).fontFamily.startsWith('"Noto Serif KR"')) seen.wrong++;
        }
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    for (let i = 0; i < 3; i++) {
      await page.reload();
      await expect(page.getByRole("heading", { name: "설정" })).toBeVisible();
      const seen = await page.evaluate(() => (window as unknown as { seen: { frames: number; wrong: number } }).seen);
      expect(seen.frames).toBeGreaterThan(0);
      expect(seen.wrong).toBe(0);
    }
  });
});

test("글꼴을 받지 못하면 알리고 쓰던 글꼴로 남는다", async ({ page, user, network }) => {
  await signIn(page, user);
  await untilInstalled(page);
  await page.goto("/settings");
  await expect(fontRadio(page, "Pretendard")).toBeChecked();
  await network.goOffline();
  await fontRadio(page, "고운 돋움").click();
  await expect(page.getByRole("alert")).toContainText("「고운 돋움」 글꼴을 받지 못했습니다");
  await expect(fontRadio(page, "Pretendard")).toBeChecked();
  await expect(page.locator("body")).toHaveCSS("font-family", /^"Pretendard Variable"/);

  await network.goOnline();
  await fontRadio(page, "고운 돋움").check();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect.poll(() => drawnWith(page, "main h1")).toEqual(["Gowun Dodum"]);
});

test("글꼴을 바꿔도 화면의 줄이 밀리지 않는다", async ({ page, user }) => {
  await signIn(page, user);
  await page.goto("/settings");
  await expect(page.getByText("발급한 토큰이 없습니다.")).toBeVisible();
  const lines = () =>
    page.evaluate(() =>
      [...document.querySelectorAll("nav a, main h1, main h2, main h3, main label, main button")].map((el) => {
        const { top, height } = el.getBoundingClientRect();
        return [el.textContent, Math.round(top), Math.round(height)];
      }),
    );
  await page.evaluate(() => document.fonts.ready);
  const before = await lines();
  for (const name of ["고운 돋움", "Noto Serif KR", "기기 기본 글꼴"]) {
    await fontRadio(page, name).check();
    const first = { "고운 돋움": '"Gowun Dodum"', "Noto Serif KR": '"Noto Serif KR"' }[name] ?? "system-ui";
    await expect
      .poll(() => page.locator("body").evaluate((el) => getComputedStyle(el).fontFamily))
      .toMatch(new RegExp(`^${first}`));
    expect(await lines(), name).toEqual(before);
  }
});

test("글자 크기는 노트 본문에 적용되고, 체크박스는 글자 줄의 가운데에 있으며, 다시 켜도 남는다", async ({ page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  await body(page).click();
  await page.keyboard.type("[ ] 장보기");
  await expect(body(page).locator("li[data-task-id]")).toHaveCount(1);
  const note = page.url();
  const measure = () =>
    body(page)
      .locator("li")
      .evaluate((li) => {
        const line = li.querySelector("p")!;
        const middle = (el: Element) => el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2;
        return { size: getComputedStyle(line).fontSize, off: middle(li.querySelector("input")!) - middle(line) };
      });
  const normal = await measure();
  expect(normal.size).toBe("15px");

  await page.goto("/settings");
  await page.getByRole("button", { name: "아주 크게" }).click();
  await page.goto(note);
  await expect(body(page).locator("li")).toHaveCount(1);
  const larger = await measure();
  expect(larger.size).toBe("19px");
  expect(Math.abs(larger.off - normal.off)).toBeLessThan(0.6);
});

test("데스크톱 앱처럼 파일로 된 글꼴만 허용해도 모든 글꼴을 읽는다", async ({ page }) => {
  await page.route("/", async (route) => {
    const response = await route.fetch();
    // What the CSP in src-tauri/tauri.conf.json comes to for fonts.
    await route.fulfill({ response, headers: { ...response.headers(), "content-security-policy": "font-src 'self'" } });
  });
  await page.goto("/");
  const { read, refused } = await page.evaluate(async () => {
    const read: string[] = [];
    const refused: string[] = [];
    await Promise.all(
      [...document.fonts].map((face) => {
        const name = face.family.replaceAll('"', "");
        return face.load().then(
          () => read.push(name),
          () => refused.push(`${name} ${face.unicodeRange}`),
        );
      }),
    );
    return { read, refused };
  });
  expect(refused).toEqual([]);
  expect(read).toContain("JetBrains Mono Variable");
});
