/**
 * How the app looks on this device: the font, and the size of what is written in 노트 (ADR-0033). Kept in localStorage,
 * for the page to have it before its first paint, and past a logout. `src/styles/fonts.css` has the fonts' files.
 */

import { useSyncExternalStore } from "react";
import gowunCommon from "../fonts/gowun-dodum-common.woff2?url";
import gowunRest from "../fonts/gowun-dodum-rest.woff2?url";
import notoCommon from "../fonts/noto-serif-kr-common.woff2?url";
import notoRest from "../fonts/noto-serif-kr-rest.woff2?url";
import { getPlatform } from "./platform";

interface Font {
  label: string;
  /** For `font-family`. */
  stack: string;
  previewStack: string;
  /** What to load when it is chosen. Null for a font that is there already. */
  needs: { family: string; files: string[] } | null;
}

/** `--font-sans` in globals.css. */
const PRETENDARD = '"Pretendard Variable", Pretendard, system-ui, sans-serif';
const DEVICE = 'system-ui, -apple-system, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';

const present = (label: string, stack: string): Font => ({ label, stack, previewStack: stack, needs: null });
const downloaded = (label: string, family: string, files: string[]): Font => ({
  label,
  stack: `"${family}", "${family} Rest", ${PRETENDARD}`,
  previewStack: `"${family} Preview", ${PRETENDARD}`,
  needs: { family, files },
});

export const FONTS = {
  pretendard: present("Pretendard", PRETENDARD),
  "gowun-dodum": downloaded("고운 돋움", "Gowun Dodum", [gowunCommon, gowunRest]),
  "noto-serif-kr": downloaded("Noto Serif KR (명조)", "Noto Serif KR", [notoCommon, notoRest]),
  device: present("기기 기본 글꼴", DEVICE),
} satisfies Record<string, Font>;

/** `scale` multiplies the sizes of `.note-body`, whose 15px it makes 17px and 19px. */
export const TEXT_SIZES = {
  normal: { label: "보통", scale: "1" },
  large: { label: "크게", scale: "calc(17 / 15)" },
  larger: { label: "아주 크게", scale: "calc(19 / 15)" },
};

export type FontId = keyof typeof FONTS;
export type TextSize = keyof typeof TEXT_SIZES;

/** Where a choice is kept, and the CSS it sets. */
const FONT = { key: "zk-note.font", property: "--font-sans" };
const TEXT_SIZE = { key: "zk-note.text-size", property: "--note-scale" };

const mapValues = <T>(of: Record<string, T>, to: (value: T) => unknown) =>
  Object.fromEntries(Object.entries(of).map(([key, value]) => [key, to(value)]));

/** How long to show nothing for a font that is not on this device any more. One that is takes some tens of ms. */
const FONT_WAIT_MS = 1_000;

/**
 * Runs in <head>, after the styles and before anything is painted. A chosen font that is still being read would have the
 * text appear in another and then move, so the page shows once it is there.
 */
export const APPLY_APPEARANCE = `(() => {
  const root = document.documentElement;
  const read = (key, values) => {
    try {
      const value = localStorage.getItem(key);
      return Object.hasOwn(values, value) ? values[value] : undefined;
    } catch {}
  };
  const scale = read("${TEXT_SIZE.key}", ${JSON.stringify(mapValues(TEXT_SIZES, ({ scale }) => scale))});
  if (scale) root.style.setProperty("${TEXT_SIZE.property}", scale);
  const font = read("${FONT.key}", ${JSON.stringify(
    mapValues(FONTS, ({ stack, needs }) => ({ stack, family: needs?.family })),
  )});
  if (!font) return;
  root.style.setProperty("${FONT.property}", font.stack);
  if (!font.family) return;
  root.dataset.fontPending = "";
  const show = () => delete root.dataset.fontPending;
  document.fonts.load('1em "' + font.family + '"', "가").then(show, show);
  setTimeout(show, ${FONT_WAIT_MS});
})()`;

interface Appearance {
  font: FontId;
  textSize: TextSize;
  /** The font on its way to being `font`, or the last that did not arrive. */
  download: { font: FontId; hasFailed: boolean } | null;
}

let current: Appearance | undefined;
const listeners = new Set<() => void>();

function stored<T extends string>(key: string, values: Record<T, unknown>, fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    return value !== null && Object.hasOwn(values, value) ? (value as T) : fallback;
  } catch {
    return fallback;
  }
}

function appearance(): Appearance {
  return (current ??= {
    font: stored(FONT.key, FONTS, "pretendard"),
    textSize: stored(TEXT_SIZE.key, TEXT_SIZES, "normal"),
    download: null,
  });
}

function update(change: Partial<Appearance>): void {
  current = { ...appearance(), ...change };
  for (const listener of listeners) listener();
}

export function useAppearance(): Appearance {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, appearance);
}

function apply({ key, property }: typeof FONT, choice: string, css: string): void {
  document.documentElement.style.setProperty(property, css);
  try {
    localStorage.setItem(key, choice);
  } catch (error) {
    console.warn("화면 설정을 이 기기에 남기지 못했습니다:", error);
  }
}

export function chooseTextSize(textSize: TextSize): void {
  apply(TEXT_SIZE, textSize, TEXT_SIZES[textSize].scale);
  update({ textSize });
}

/** Has the app in `font` once all of it is on this device, unless another is chosen meanwhile. */
export async function chooseFont(font: FontId): Promise<void> {
  const download = { font, hasFailed: false };
  const isLatest = () => appearance().download === download;
  update({ download });
  const { stack, needs } = FONTS[font];
  try {
    if (needs) {
      await keep(needs.files);
      await document.fonts.load(`1em "${needs.family}"`, "가");
    }
    if (isLatest()) {
      apply(FONT, font, stack);
      update({ font, download: null });
    }
  } catch (error) {
    console.warn("글꼴을 받지 못했습니다:", error);
    if (isLatest()) update({ download: { font, hasFailed: true } });
  }
  // Again, since another tab that opened meanwhile drops what it does not know to be chosen.
  await keepChosenFont();
}

/** Where the service worker finds the font with no network (ADR-0031). It is not in the shell, which every device keeps. */
const KEPT_FONTS = "zk-note-fonts";

/** Has the font in use kept, and no other. At the start too: a new version of the app may have other files for it. */
export async function keepChosenFont(): Promise<void> {
  try {
    if ((await openKept()) === null) return;
    await keep(wantedFiles());
  } catch {
    // Offline, or no room. The next start tries again.
    return;
  }
  await dropUnwanted();
}

/** The files of the font in use, and of one on its way. */
function wantedFiles(): string[] {
  const { font, download } = appearance();
  const wanted = download === null || download.hasFailed ? [font] : [font, download.font];
  return wanted.flatMap((id) => FONTS[id].needs?.files ?? []);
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
  if (files.length === 0) return;
  const cache = await openKept();
  await Promise.all(
    files.map(async (file) => {
      if (await cache?.match(file, { ignoreVary: true })) return;
      const response = await fetch(file);
      if (!response.ok) throw new Error(`${file}: ${response.status}`);
      await (cache ? cache.put(file, response) : response.arrayBuffer());
    }),
  );
}

/** Never rejects: what is left over goes at the next start. */
async function dropUnwanted(): Promise<void> {
  try {
    const cache = await openKept();
    if (cache === null) return;
    const files = wantedFiles();
    if (files.length === 0) return void (await caches.delete(KEPT_FONTS));
    const others = (await cache.keys()).filter(({ url }) => !files.includes(new URL(url).pathname));
    await Promise.all(others.map((request) => cache.delete(request, { ignoreVary: true })));
  } catch (error) {
    console.warn("쓰지 않는 글꼴을 지우지 못했습니다:", error);
  }
}
