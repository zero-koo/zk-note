// 앱 아이콘 파일을 icon.svg 에서 모두 다시 만든다: `pnpm icons`. iconutil 을 쓰므로 macOS 에서만 돈다.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "@playwright/test";
import { STARTUP_IMAGES } from "../../src/lib/startup-images.ts";

const root = resolve(import.meta.dirname, "../..");
const web = join(root, "public");
const desktop = join(root, "src-tauri/icons");
const android = join(root, "android/app/src/main/res/drawable");
const source = readFileSync(join(import.meta.dirname, "icon.svg"), "utf8");

// macOS 는 1024 캔버스에서 네 변에 100 씩 비운다. 내림해야 바탕의 변이 픽셀에 맞는다.
const macMargin = (size) => Math.floor((size * 100) / 1024);

const temp = mkdtempSync(join(tmpdir(), "zk-note-icons-"));
const browser = await chromium.launch();
try {
  const page = await browser.newPage();

  /** 페이지에 그림을 띄우고 그 SVG 를 준다. `square`: 모서리까지 채운다. 기기가 스스로 모서리를 깎는 곳에 쓴다. */
  const showIcon = async (
    size,
    { mark = size <= 32 ? "mark-small" : "mark", square = false, margin = 0, shrink = 1 } = {},
  ) => {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>body{margin:0}svg{display:block}</style>${source}`);
    return page.evaluate(
      (look) => {
        const svg = document.querySelector("svg");
        const unit = 100 / (look.size - 2 * look.margin);
        const edge = -look.margin * unit;
        svg.setAttribute("viewBox", `${edge} ${edge} ${look.size * unit} ${look.size * unit}`);
        if (look.square) {
          svg.querySelector("#tile").removeAttribute("rx");
        }
        for (const group of svg.querySelectorAll("g")) {
          if (group.id !== look.mark) {
            group.remove();
          }
        }
        const drawing = svg.querySelector("g");
        drawing.removeAttribute("display");
        if (look.shrink !== 1) {
          const gap = 50 * (1 - look.shrink);
          drawing.setAttribute(
            "transform",
            `translate(${gap} ${gap}) scale(${look.shrink}) ${drawing.getAttribute("transform")}`,
          );
        }
        for (const node of svg.childNodes) {
          if (node.nodeType === Node.COMMENT_NODE) {
            node.remove();
          }
        }
        return new XMLSerializer().serializeToString(svg).replace(/\n\s*/gu, "");
      },
      { size, mark, square, margin, shrink },
    );
  };
  const png = async (path, size, shape) => {
    await showIcon(size, shape);
    await page.screenshot({ path, omitBackground: true });
  };

  const svg = async (path, mark) => writeFileSync(path, `${await showIcon(100, { mark })}\n`);

  await svg(join(root, "src/components/layout/logo.svg"), "mark");
  await svg(join(web, "favicon.svg"), "mark-small");
  await png(join(web, "favicon-32.png"), 32);
  await png(join(web, "icon-192.png"), 192);
  await png(join(web, "icon-512.png"), 512);
  // 기기가 가운데 80% 만 남기고 자를 수 있다. 자른 뒤의 비율이 다른 아이콘과 같게 그만큼 줄인다.
  await png(join(web, "icon-maskable-512.png"), 512, { square: true, shrink: 0.8 });
  await png(join(web, "apple-touch-icon.png"), 180, { square: true });

  // 설치한 앱의 아이콘을 길게 눌렀을 때의 그림(ADR-0056). Android 가 동그랗게 깎는다. 선은 icons.tsx 의 file, checks, calendar 다.
  const shortcuts = {
    note: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
    task: '<path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/><path d="M13 6h8M13 12h8M13 18h8"/>',
    daily: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  };
  for (const [name, paths] of Object.entries(shortcuts)) {
    await page.setViewportSize({ width: 192, height: 192 });
    await page.setContent(
      `<body style="margin:0;height:100vh;display:grid;place-items:center;background:#E8F0FE"><svg width="88" height="88" viewBox="0 0 24 24" fill="none" stroke="#2563EB" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`,
    );
    await page.screenshot({ path: join(web, `shortcut-${name}-192.png`) });
  }

  // 안드로이드 앱(ADR-0057). 그곳의 벡터 형식으로 옮긴다. `size` 는 dp, `room` 은 그림의 바깥에 두는 여백(바탕의 변이 100).
  const vector = async (name, size, { mark = "mark", tile = false, room = 0, white = false } = {}) => {
    await showIcon(100, { mark });
    const paths = await page.evaluate(
      ([withTile, isWhite]) => {
        const { matrix } = document.querySelector("g").transform.baseVal.consolidate() ?? { matrix: new DOMMatrix() };
        const rounded = (rect) => {
          const [left, top, width, r] = ["x", "y", "width", "rx"].map((side) => rect[side].baseVal.value);
          const line = width - 2 * r;
          return `M${left + r},${top}h${line}a${r},${r} 0 0 1 ${r},${r}v${line}a${r},${r} 0 0 1 ${-r},${r}h${-line}a${r},${r} 0 0 1 ${-r},${-r}v${-line}a${r},${r} 0 0 1 ${r},${-r}z`;
        };
        const fill = (rect) =>
          `<path android:fillColor="${isWhite ? "#FFFFFF" : rect.getAttribute("fill")}" android:pathData="${rounded(rect)}" />`;
        const line = document.querySelector("g path");
        return {
          tile: withTile ? fill(document.querySelector("#tile")) : "",
          place: [matrix.a, matrix.e, matrix.f].map((number) => Number(number.toFixed(3))),
          marks: `${fill(document.querySelector("g rect"))}
        <path android:pathData="${line.getAttribute("d")}" android:strokeColor="#FFFFFF" android:strokeWidth="${line.getAttribute("stroke-width")}" android:strokeLineCap="round" android:strokeLineJoin="round" />`,
        };
      },
      [tile, white],
    );
    const view = 100 + 2 * room;
    const [scale, x, y] = paths.place;
    writeFileSync(
      join(android, `${name}.xml`),
      `<?xml version="1.0" encoding="utf-8"?>
<!-- \`pnpm icons\` 가 design/icon/icon.svg 에서 만든다. -->
<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="${size}dp" android:height="${size}dp" android:viewportWidth="${view}" android:viewportHeight="${view}">
    ${paths.tile}
    <group android:scaleX="${scale}" android:scaleY="${scale}" android:translateX="${x + room}" android:translateY="${y + room}">
        ${paths.marks}
    </group>
</vector>
`.replace(/\n +\n/gu, "\n"),
    );
  };
  // 108dp 가운데 72dp 만 남기고 잘린다. 그 72dp 가 다른 아이콘의 바탕이다.
  await vector("icon_foreground", 108, { room: 25 });
  await vector("icon_monochrome", 108, { room: 25, white: true });
  // 알림과 알림창 버튼. 색 없이 24dp 로 작게 보여, 바탕의 여백을 거의 다 자른다.
  await vector("mark", 24, { mark: "mark-small", room: -12, white: true });
  await vector("tile", 24, { mark: "mark-small", tile: true });

  // iPad 의 홈 화면 앱이 켜지는 동안 보이는 그림.
  mkdirSync(join(web, "startup"), { recursive: true });
  const icon = await showIcon(256);
  for (const { href, width, height, canvas } of STARTUP_IMAGES) {
    await page.setViewportSize({ width, height });
    await page.setContent(
      `<body style="margin:0;height:100vh;display:grid;place-items:center;background:${canvas}"><div style="width:256px">${icon}</div>`,
    );
    await page.screenshot({ path: join(web, href) });
  }

  const iconset = join(temp, "icon.iconset");
  mkdirSync(iconset);
  const mac = (name, size) => png(join(iconset, name), size, { margin: macMargin(size) });
  // 16px 와 32px 는 넣지 않는다. macOS 26 은 그 크기의 그림을 앱 아이콘 모양으로 알아보지 못해 판 안에 작게 넣는다.
  // 없으면 큰 그림을 줄여 쓴다.
  await mac("icon_32x32@2x.png", 64);
  for (const size of [128, 256, 512]) {
    await mac(`icon_${size}x${size}.png`, size);
    await mac(`icon_${size}x${size}@2x.png`, size * 2);
  }
  execFileSync("iconutil", ["-c", "icns", iconset, "-o", join(desktop, "icon.icns")]);
  await png(join(desktop, "32x32.png"), 32, { margin: macMargin(32) });
  copyFileSync(join(iconset, "icon_128x128.png"), join(desktop, "128x128.png"));
  copyFileSync(join(iconset, "icon_128x128@2x.png"), join(desktop, "128x128@2x.png"));

  // Windows 용은 여백이 없다. 여섯 크기를 한 그림에서 만들고 대부분 작아서 작은 크기용을 준다.
  const windows = join(temp, "windows.svg");
  await svg(windows, "mark-small");
  execFileSync("pnpm", ["tauri", "icon", windows, "-o", temp], { cwd: root, stdio: "pipe" });
  copyFileSync(join(temp, "icon.ico"), join(desktop, "icon.ico"));
} finally {
  await browser.close();
  rmSync(temp, { recursive: true, force: true });
}
