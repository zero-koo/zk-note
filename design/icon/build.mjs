// 앱 아이콘 파일을 icon.svg 에서 모두 다시 만든다: `pnpm icons`. iconutil 을 쓰므로 macOS 에서만 돈다.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "@playwright/test";

const root = resolve(import.meta.dirname, "../..");
const web = join(root, "public");
const desktop = join(root, "src-tauri/icons");
const source = readFileSync(join(import.meta.dirname, "icon.svg"), "utf8");

// macOS 는 1024 캔버스에서 네 변에 100 씩 비운다. 내림해야 바탕의 변이 픽셀에 맞는다.
const macMargin = (size) => Math.floor((size * 100) / 1024);

const temp = mkdtempSync(join(tmpdir(), "zk-note-icons-"));
const browser = await chromium.launch();
try {
  const page = await browser.newPage();

  /** 페이지에 그림을 띄우고 그 SVG 를 준다. `square`: 모서리까지 채운다. 기기가 스스로 모서리를 깎는 곳에 쓴다. */
  const showIcon = async (size, { mark = size <= 32 ? "mark-small" : "mark", square = false, margin = 0 } = {}) => {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>body{margin:0}svg{display:block}</style>${source}`);
    return page.evaluate(
      ({ size, mark, square, margin }) => {
        const svg = document.querySelector("svg");
        const unit = 100 / (size - 2 * margin);
        svg.setAttribute("viewBox", `${-margin * unit} ${-margin * unit} ${size * unit} ${size * unit}`);
        if (square) svg.querySelector("#tile").removeAttribute("rx");
        for (const group of svg.querySelectorAll("g")) if (group.id !== mark) group.remove();
        svg.querySelector("g").removeAttribute("display");
        for (const node of svg.childNodes) if (node.nodeType === Node.COMMENT_NODE) node.remove();
        return new XMLSerializer().serializeToString(svg).replace(/\n\s*/g, "");
      },
      { size, mark, square, margin },
    );
  };
  const png = async (path, size, shape) => {
    await showIcon(size, shape);
    await page.screenshot({ path, omitBackground: true });
  };

  // 탭은 아이콘을 16px 로 그린다.
  writeFileSync(join(web, "favicon.svg"), `${await showIcon(100, { mark: "mark-small" })}\n`);
  await png(join(web, "favicon-32.png"), 32);
  await png(join(web, "icon-192.png"), 192);
  await png(join(web, "icon-512.png"), 512);
  await png(join(web, "icon-maskable-512.png"), 512, { square: true });
  await png(join(web, "apple-touch-icon.png"), 180, { square: true });

  // iPad 의 홈 화면 앱이 켜지는 동안 보이는 그림. 크기의 목록은 src/routes/__root.tsx 의 `STARTUP_IMAGES` 와 같다.
  mkdirSync(join(web, "startup"), { recursive: true });
  const icon = await showIcon(128);
  for (const [width, height] of [[834, 1194], [834, 1210]]) {
    for (const [scheme, canvas] of [["light", "#FFFFFF"], ["dark", "#17181C"]]) {
      for (const orientation of ["portrait", "landscape"]) {
        const [w, h] = orientation === "portrait" ? [width, height] : [height, width];
        await page.setViewportSize({ width: w * 2, height: h * 2 });
        await page.setContent(
          `<body style="margin:0;height:100vh;display:grid;place-items:center;background:${canvas}"><div style="width:256px;height:256px">${icon}</div>`,
        );
        await page.screenshot({ path: join(web, "startup", `${width}x${height}-${orientation}-${scheme}.png`) });
      }
    }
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
  execFileSync("pnpm", ["tauri", "icon", join(web, "favicon.svg"), "-o", temp], { cwd: root, stdio: "pipe" });
  copyFileSync(join(temp, "icon.ico"), join(desktop, "icon.ico"));
} finally {
  await browser.close();
  rmSync(temp, { recursive: true, force: true });
}
