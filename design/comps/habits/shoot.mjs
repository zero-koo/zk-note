// node design/comps/habits/shoot.mjs   시안의 스크린샷과 오너에게 보낼 그림을 다시 찍는다.
// → shots/<이름>-{wide,phone}-{light,dark}.png (1280×860, 390×844), shots/owner/*.png
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url)), OUT = fileURLToPath(new URL("./shots/", import.meta.url));
const PORT = 8791, URL_ = `http://localhost:${PORT}/design/comps/habits/?bar=0&`;
const SHOTS = {
  "a-today": "v=a", "b-today": "v=b", "c-today": "v=c",
  "a-today-2": "v=a&n=2", "b-today-2": "v=b&n=2", "c-today-2": "v=c&n=2",
  "a-today-9": "v=a&n=9", "b-today-9": "v=b&n=9", "c-today-9": "v=c&n=9", "a-today-9-open": "v=a&n=9&all=1",
  "a-past-day": "v=a&d=2026-12-22",
  "list": "scene=list&n=9", "record-weekly": "scene=record&id=run", "record-daily": "scene=record&id=phone&n=9",
  "add": "scene=add", "edit": "scene=edit&id=run",
  "empty": "n=0", "empty-menu": "n=0&menu=1", "empty-add": "n=0&scene=add", "empty-list": "n=0&scene=list",
};
mkdirSync(`${OUT}owner`, { recursive: true });
const server = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1"], { cwd: ROOT, stdio: "ignore" });
const browser = await chromium.launch();
const faults = [];
try {
  for (let i = 0; i < 50 && !(await fetch(URL_).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 100));
  const open = async (width, height, scale = 1) => {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, hasTouch: width < 761, isMobile: width < 761 });
    const page = await context.newPage();
    page.on("pageerror", (e) => faults.push(String(e)));
    return page;
  };
  const show = async (page, query) => {
    await page.goto(URL_ + query, { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
  };
  /** 휴대폰에서 누르는 자리가 44px 보다 작거나, 화면이 옆으로 넘치면 적는다. */
  const check = (page, name) => page.evaluate(({ name }) => {
    const out = [];
    if (document.documentElement.scrollWidth > innerWidth) out.push(`${name}: 옆으로 넘침`);
    const screen = document.querySelector(".screen");
    if (screen.scrollWidth > screen.clientWidth) out.push(`${name}: 화면이 옆으로 넘침`);
    if (innerWidth < 761) for (const el of document.querySelectorAll("main button:enabled, .dlg button, .dlg input")) {
      const r = el.getBoundingClientRect(), a = getComputedStyle(el, "::after"), grow = (side) => (a.content === "none" ? 0 : -2 * Number.parseFloat(a[side]));
      const w = r.width + grow("left"), h = r.height + grow("top");
      if (r.width > 0 && (w < 44 || h < 44)) out.push(`${name}: ${el.className || el.textContent} ${w.toFixed(1)}×${h.toFixed(1)}`);
    }
    return out;
  }, { name });
  const SIZES = [["wide", 1280, 860], ["phone", 390, 844]];
  await Promise.all(SIZES.flatMap(([size, w, h]) => ["light", "dark"].map(async (theme) => {
    const page = await open(w, h);
    for (const [name, query] of Object.entries(SHOTS)) {
      await show(page, `${query}&theme=${theme}`);
      if (theme === "light") faults.push(...(await check(page, `${name}-${size}`)));
      await page.screenshot({ path: `${OUT}${name}-${size}-${theme}.png` });
    }
  })));

  // 오너에게 보낼 그림. 채팅에서 줄여 봐도 읽히게 한 장에 두셋만 놓는다.
  const phone = await open(390, 844, 2);
  const shot = async (query, height) => {
    await show(phone, `${query}&theme=light`);
    return `data:image/png;base64,${(await phone.screenshot({ clip: { x: 0, y: 0, width: 390, height } })).toString("base64")}`;
  };
  const sheet = async (file, items) => {
    const page = await open(items.length * 430 + 40, 900, 1.5);
    await page.setContent(`<style>${readFileSync(new URL("./sheet.css", import.meta.url), "utf8")}</style><div>${items.map(([t, s, src]) => `<figure><figcaption><b>${t}</b>${s}</figcaption><img src="${src}"></figure>`).join("")}</div>`);
    await page.evaluate(() => document.fonts.ready);
    await page.locator("div").screenshot({ path: `${OUT}owner/${file}.png` });
  };
  await sheet("1-three-rows", [["가", "이름 칩 (추천)", await shot("v=a", 560)], ["나", "둥근 아이콘", await shot("v=b", 560)], ["다", "이번 주 표", await shot("v=c", 560)]]);
  await sheet("2-nine-habits", [["가", "9개, 모두 편 것", await shot("v=a&n=9&all=1", 720)], ["나", "9개", await shot("v=b&n=9", 720)], ["다", "9개", await shot("v=c&n=9", 720)]]);
  const wide = await open(1280, 720, 1.5);
  await show(wide, "v=a&theme=light");
  await wide.screenshot({ path: `${OUT}owner/3-wide.png` });
  await sheet("4-record-and-add", [["기록", "달리기, 일주일에 3번", await shot("scene=record&id=run", 844)], ["더하기", "아래에서 올라온다", await shot("scene=add&n=5", 844)]]);
} finally {
  await browser.close();
  server.kill();
}
console.log(faults.length ? faults.join("\n") : "넘치거나 작은 것 없음");
