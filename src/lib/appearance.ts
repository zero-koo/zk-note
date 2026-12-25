/**
 * How the app looks on this device: its theme (ADR-0037), its fonts, and the size and line height of what is written in
 * 노트 (ADR-0033). Kept in localStorage, for the page to have it before its first paint, and past a logout. `src/styles/fonts.css` has the fonts'
 * files.
 */

import { useSyncExternalStore } from "react";
import d2codingWhole from "../fonts/d2coding-whole.woff2?url";
import gowunCommon from "../fonts/gowun-dodum-common.woff2?url";
import gowunRest from "../fonts/gowun-dodum-rest.woff2?url";
import notoCommon from "../fonts/noto-serif-kr-common.woff2?url";
import notoRest from "../fonts/noto-serif-kr-rest.woff2?url";
import penCommon from "../fonts/pen-common.woff2?url";
import penRest from "../fonts/pen-rest.woff2?url";
import { getPlatform } from "./platform/index.tsx";
import { CANVAS } from "./startup-images.ts";

/** What a font is for. One is chosen for each. */
export type FontUse = "text" | "code";

interface Font {
  use: FontUse;
  label: string;
  /** Said under the label. */
  note?: string;
  /** For `font-family`. */
  stack: string;
  previewStack: string;
  /** What to load when it is chosen. Null for a font that is there already. */
  needs: { family: string; files: string[] } | null;
}

/** `--font-sans` and `--font-mono` in globals.css. */
const PRETENDARD = '"Pretendard Variable", Pretendard, system-ui, sans-serif';
const JETBRAINS_MONO = '"JetBrains Mono Variable", "JetBrains Mono", ui-monospace, monospace';
const DEVICE = 'system-ui, -apple-system, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';

const present = (use: FontUse, label: string, stack: string): Font => ({
  use,
  label,
  stack,
  previewStack: stack,
  needs: null,
});
const downloaded = (label: string, family: string, files: string[]): Font => ({
  use: "text",
  label,
  stack: `"${family}", "${family} Rest", ${PRETENDARD}`,
  previewStack: `"${family} Preview", ${PRETENDARD}`,
  needs: { family, files },
});

export const FONTS = {
  pretendard: present("text", "Pretendard", PRETENDARD),
  "gowun-dodum": downloaded("고운 돋움", "Gowun Dodum", [gowunCommon, gowunRest]),
  "noto-serif-kr": downloaded("Noto Serif KR (명조)", "Noto Serif KR", [notoCommon, notoRest]),
  // 나눔손글씨 펜 drawn larger. Its license keeps its name from a changed file (src/fonts/README.md).
  pen: { ...downloaded("손글씨 펜", "ZK Pen", [penCommon, penRest]), note: "나눔손글씨 펜을 고쳐 만듦" },
  device: present("text", "기기 기본 글꼴", DEVICE),
  "jetbrains-mono": present("code", "JetBrains Mono", JETBRAINS_MONO),
  d2coding: {
    use: "code",
    label: "D2Coding",
    note: "한글 폭이 영문의 두 배",
    stack: `"D2Coding", ${JETBRAINS_MONO}`,
    previewStack: `"D2Coding Preview", ${JETBRAINS_MONO}`,
    needs: { family: "D2Coding", files: [d2codingWhole] },
  },
} satisfies Record<string, Font>;

/** `css` is the `color-scheme` of the page, by which every color picks its side of `light-dark()`. `canvas` is for the bar around it. */
export const THEMES = {
  light: { label: "라이트", css: "light", canvas: CANVAS.light },
  dark: { label: "다크", css: "dark", canvas: CANVAS.dark },
  system: { label: "기기 설정", css: "light dark" },
};

/** `css` multiplies the sizes of `.note-body`, whose 15px it makes 17px and 19px. */
export const TEXT_SIZES = {
  normal: { label: "보통", css: "1" },
  large: { label: "크게", css: "calc(17 / 15)" },
  larger: { label: "아주 크게", css: "calc(19 / 15)" },
};

/** `css` is the line height of `.note-body`. */
export const LINE_HEIGHTS = {
  tight: { label: "좁게", css: "1.5" },
  normal: { label: "보통", css: "1.7" },
  wide: { label: "넓게", css: "1.9" },
};

export type Theme = keyof typeof THEMES;
export type FontId = keyof typeof FONTS;
export type TextSize = keyof typeof TEXT_SIZES;
export type LineHeight = keyof typeof LINE_HEIGHTS;

export const fontsFor = (use: FontUse) => (Object.keys(FONTS) as FontId[]).filter((id) => FONTS[id].use === use);

interface Setting<T extends string> {
  /** Where the choice is kept. */
  key: string;
  /** The CSS it sets. */
  property: string;
  /** `family` is a font to wait for before the page shows, `canvas` the `theme-color`. */
  values: Record<T, { css: string; family?: string; canvas?: string }>;
  standard: T;
}

const fontSetting = (key: string, property: string, use: FontUse, standard: FontId): Setting<FontId> => ({
  key,
  property,
  values: Object.fromEntries(
    fontsFor(use).map((id) => [id, { css: FONTS[id].stack, family: FONTS[id].needs?.family }]),
  ) as Setting<FontId>["values"],
  standard,
});

const FONT: Record<FontUse, Setting<FontId>> = {
  text: fontSetting("zk-note.font", "--font-sans", "text", "pretendard"),
  code: fontSetting("zk-note.code-font", "--font-mono", "code", "jetbrains-mono"),
};
const THEME: Setting<Theme> = {
  key: "zk-note.theme",
  property: "color-scheme",
  values: THEMES,
  standard: "system",
};
const TEXT_SIZE: Setting<TextSize> = {
  key: "zk-note.text-size",
  property: "--note-scale",
  values: TEXT_SIZES,
  standard: "normal",
};
const LINE_HEIGHT: Setting<LineHeight> = {
  key: "zk-note.line-height",
  property: "--note-line-height",
  values: LINE_HEIGHTS,
  standard: "normal",
};

/** How long to show nothing for a font that is not on this device any more. One that is takes some tens of ms. */
const FONT_WAIT_MS = 1000;

/**
 * Runs in <head>, after the styles and before anything is painted. A chosen font that is still being read would have the
 * text appear in another and then move, so the page shows once it is there.
 * The desktop app allows this by its hash, which Tauri takes as it builds.
 */
export const APPLY_APPEARANCE = `(() => {
  const root = document.documentElement;
  const families = [];
  for (const { key, property, values } of ${JSON.stringify([THEME, FONT.text, FONT.code, TEXT_SIZE, LINE_HEIGHT])}) {
    try {
      const value = localStorage.getItem(key);
      if (!Object.hasOwn(values, value)) continue;
      root.style.setProperty(property, values[value].css);
      if (values[value].family) families.push(values[value].family);
      if (!values[value].canvas) continue;
      const meta = document.createElement("meta");
      meta.name = "theme-color";
      meta.content = values[value].canvas;
      meta.dataset.chosenTheme = "";
      document.head.prepend(meta);
    } catch {}
  }
  if (families.length === 0) return;
  root.dataset.fontPending = "";
  const show = () => delete root.dataset.fontPending;
  Promise.allSettled(families.map((family) => document.fonts.load('1em "' + family + '"', "가"))).then(show);
  setTimeout(show, ${FONT_WAIT_MS});
})()`;

/** A font on its way to being the chosen one, or the last that did not arrive. */
type Download = { font: FontId; hasFailed: boolean } | null;

interface Appearance {
  theme: Theme;
  fonts: Record<FontUse, FontId>;
  downloads: Record<FontUse, Download>;
  textSize: TextSize;
  lineHeight: LineHeight;
}

let current: Appearance | undefined;
const listeners = new Set<() => void>();

function stored<T extends string>({ key, values, standard }: Setting<T>): T {
  try {
    const value = localStorage.getItem(key);
    return value !== null && Object.hasOwn(values, value) ? (value as T) : standard;
  } catch {
    return standard;
  }
}

function appearance(): Appearance {
  current ??= {
    theme: stored(THEME),
    fonts: { text: stored(FONT.text), code: stored(FONT.code) },
    downloads: { text: null, code: null },
    textSize: stored(TEXT_SIZE),
    lineHeight: stored(LINE_HEIGHT),
  };
  return current;
}

function update(change: Partial<Appearance>): void {
  current = { ...appearance(), ...change };
  for (const listener of listeners) {
    listener();
  }
}

export function useAppearance(): Appearance {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, appearance);
}

function show<T extends string>({ property, values }: Setting<T>, choice: T): void {
  document.documentElement.style.setProperty(property, values[choice].css);
}

function store<T extends string>({ key }: Setting<T>, choice: T): void {
  try {
    localStorage.setItem(key, choice);
  } catch (error) {
    console.warn("화면 설정을 이 기기에 남기지 못했습니다:", error);
  }
}

function apply<T extends string>(setting: Setting<T>, choice: T): void {
  show(setting, choice);
  store(setting, choice);
}

export function chooseTheme(theme: Theme): void {
  store(THEME, theme);
  wear(theme);
}

/** Has the window, or the browser's bar, in the theme too, and follows what another tab chooses. */
export function watchTheme(): void {
  wear(stored(THEME));
  globalThis.addEventListener("storage", ({ key }) => {
    // Null when all is cleared.
    if (key === THEME.key || key === null) {
      wear(stored(THEME));
    }
  });
}

function wear(theme: Theme): void {
  show(THEME, theme);
  update({ theme });
  void themeFrame(theme);
}

async function themeFrame(theme: Theme): Promise<void> {
  try {
    await (await getPlatform()).setFrameTheme(theme);
  } catch (error) {
    console.warn("창에 테마를 입히지 못했습니다:", error);
  }
}

export function chooseTextSize(textSize: TextSize): void {
  apply(TEXT_SIZE, textSize);
  update({ textSize });
}

export function chooseLineHeight(lineHeight: LineHeight): void {
  apply(LINE_HEIGHT, lineHeight);
  update({ lineHeight });
}

/** Has the app in `font` once all of it is on this device, unless another for the same use is chosen meanwhile. */
export async function chooseFont(font: FontId): Promise<void> {
  const { use, needs } = FONTS[font];
  const download: Download = { font, hasFailed: false };
  const isLatest = () => appearance().downloads[use] === download;
  const setDownload = (next: Download) => update({ downloads: { ...appearance().downloads, [use]: next } });
  setDownload(download);
  try {
    if (needs) {
      await keep(needs.files);
      await document.fonts.load(`1em "${needs.family}"`, "가");
    }
    if (isLatest()) {
      apply(FONT[use], font);
      update({ fonts: { ...appearance().fonts, [use]: font } });
      setDownload(null);
    }
  } catch (error) {
    console.warn("글꼴을 받지 못했습니다:", error);
    if (isLatest()) {
      setDownload({ font, hasFailed: true });
    }
  }
  // Again, since another tab that opened meanwhile drops what it does not know to be chosen.
  await keepChosenFonts();
}

/** Where the service worker finds the fonts with no network (ADR-0031). They are not in the shell, which every device keeps. */
const KEPT_FONTS = "zk-note-fonts";

/** Has the fonts in use kept, and no others. At the start too: a new version of the app may have other files for them. */
export async function keepChosenFonts(): Promise<void> {
  try {
    if ((await openKept()) === null) {
      return;
    }
    await keep(filesInUse());
  } catch {
    // Offline, or no room. The next start tries again.
    return;
  }
  await dropUnwanted();
}

const filesOf = (fonts: FontId[]) => fonts.flatMap((id) => FONTS[id].needs?.files ?? []);
/** By what is stored: another tab may have chosen since this one looked. */
const filesInUse = () => filesOf([stored(FONT.text), stored(FONT.code)]);

/** What those on their way have here so far. */
function filesArriving(): string[] {
  const downloads = Object.values(appearance().downloads);
  return filesOf(downloads.flatMap((download) => (download && !download.hasFailed ? [download.font] : [])));
}

/**
 * Null where nothing would read it. The desktop app has all the files, and its `tauri:` addresses cannot be cached. Some
 * private windows have no service worker.
 */
async function openKept(): Promise<Cache | null> {
  const { kind } = await getPlatform();
  const container = navigator.serviceWorker as ServiceWorkerContainer | undefined;
  return kind === "web" && container ? caches.open(KEPT_FONTS) : null;
}

/** Rejects unless every file arrives. */
async function keep(files: string[]): Promise<void> {
  if (files.length === 0) {
    return;
  }
  const cache = await openKept();
  await Promise.all(
    files.map(async (file) => {
      if (await cache?.match(file, { ignoreVary: true })) {
        return;
      }
      const response = await fetch(file);
      if (!response.ok) {
        throw new Error(`${file}: ${response.status}`);
      }
      await (cache ? cache.put(file, response) : response.arrayBuffer());
    }),
  );
}

/** Never rejects: what is left over goes at the next start. */
async function dropUnwanted(): Promise<void> {
  try {
    const cache = await openKept();
    if (cache === null) {
      return;
    }
    const files = [...filesInUse(), ...filesArriving()];
    if (files.length === 0) {
      return void (await caches.delete(KEPT_FONTS));
    }
    const others = (await cache.keys()).filter(({ url }) => !files.includes(new URL(url).pathname));
    await Promise.all(others.map((request) => cache.delete(request, { ignoreVary: true })));
  } catch (error) {
    console.warn("쓰지 않는 글꼴을 지우지 못했습니다:", error);
  }
}
