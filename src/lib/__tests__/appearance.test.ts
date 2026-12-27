import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test as it, vi } from "vitest";

const FONT_SANS = () => document.documentElement.style.getPropertyValue("--font-sans");

/** Answers to the files asked for, held until the test lets one font's go. */
let held: { file: string; answer: (response: Response) => void }[];
const arrive = (font: string) => {
  for (const { file, answer } of held) {
    if (file.includes(font)) {
      answer(new Response("font"));
    }
  }
};

/** Of the app just started. The platform too, which it loads by itself: on a busy machine that outlasts a `waitFor`. */
async function load() {
  await (await import("../platform/index.tsx")).getPlatform();
  return import("../appearance.ts");
}

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  document.documentElement.removeAttribute("style");
  held = [];
  vi.stubGlobal("fetch", (file: string) => new Promise<Response>((answer) => void held.push({ file, answer })));
  Object.defineProperty(document, "fonts", { configurable: true, value: { load: async () => [] } });
});
afterEach(() => vi.unstubAllGlobals());
afterEach(() => void Reflect.deleteProperty(navigator, "serviceWorker"));

it("받는 중에 다른 글꼴을 고르면, 먼저 고른 것이 늦게 와도 나중 것으로 남는다", async () => {
  const { chooseFont } = await load();
  const first = chooseFont("noto-serif-kr");
  const second = chooseFont("gowun-dodum");
  await vi.waitFor(() => expect(held).toHaveLength(4));
  arrive("gowun-dodum");
  await second;
  arrive("noto-serif-kr");
  await first;
  expect(FONT_SANS()).toMatch(/^"Gowun Dodum"/u);
  expect(localStorage.getItem("zk-note.font")).toBe("gowun-dodum");
});

/** `caches`, holding one cache. `kept` is what a new start would find in it. */
function stubCaches(): { kept: () => string[]; deleteAll: () => void } {
  let files = new Map<string, Response>();
  const pathOf = (request: string | Request) =>
    new URL(typeof request === "string" ? request : request.url, location.href).pathname;
  vi.stubGlobal("caches", {
    open: async () => {
      const opened = files;
      return {
        match: async (file: string) => opened.get(pathOf(file)),
        put: async (file: string, response: Response) => void opened.set(pathOf(file), response),
        keys: async () => [...opened.keys()].map((path) => ({ url: new URL(path, "http://localhost").href })),
        delete: async (request: Request) => opened.delete(pathOf(request)),
      };
    },
    delete: async () => {
      files = new Map();
      return true;
    },
  });
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: {} });
  return {
    kept: () => [...files.keys()],
    deleteAll: () => {
      files = new Map();
    },
  };
}

it("늦게 온 글꼴은 남기지 않고, 쓰는 글꼴만 남긴다", async () => {
  const { kept } = stubCaches();
  const { chooseFont } = await load();
  const first = chooseFont("noto-serif-kr");
  const second = chooseFont("gowun-dodum");
  await vi.waitFor(() => expect(held).toHaveLength(4));
  arrive("gowun-dodum");
  await second;
  arrive("noto-serif-kr");
  await first;
  expect(kept()).toHaveLength(2);
  expect(kept().every((file) => file.includes("gowun-dodum"))).toBe(true);
});

it("글꼴과 코드 글꼴을 함께 받아도 둘 다 입혀지고 남는다", async () => {
  const { kept } = stubCaches();
  const { chooseFont } = await load();
  const text = chooseFont("pen");
  const code = chooseFont("d2coding");
  await vi.waitFor(() => expect(held).toHaveLength(3));
  arrive("d2coding");
  await code;
  expect(held).toHaveLength(3);
  arrive("pen");
  await text;
  expect(FONT_SANS()).toMatch(/^"ZK Pen"/u);
  expect(document.documentElement.style.getPropertyValue("--font-mono")).toMatch(/^"D2Coding"/u);
  expect(kept().map((file) => /(?:pen|d2coding)-(?:common|rest|whole)/u.exec(file)?.[0])).toEqual(
    expect.arrayContaining(["pen-common", "pen-rest", "d2coding-whole"]),
  );
});

it("다른 탭에서 고른 글꼴을 지우지 않는다", async () => {
  const { kept } = stubCaches();
  const { chooseFont, useAppearance } = await load();
  renderHook(useAppearance);
  vi.resetModules();
  const elsewhere = (await load()).chooseFont("pen");
  await vi.waitFor(() => expect(held).toHaveLength(2));
  arrive("pen");
  await elsewhere;
  const here = chooseFont("d2coding");
  await vi.waitFor(() => expect(held).toHaveLength(3));
  arrive("d2coding");
  await here;
  expect(kept()).toHaveLength(3);
});

it("받는 동안 다른 탭이 캐시를 지워도 고른 글꼴이 남는다", async () => {
  const { kept, deleteAll } = stubCaches();
  const { chooseFont } = await load();
  const chosen = chooseFont("gowun-dodum");
  await vi.waitFor(() => expect(held).toHaveLength(2));
  deleteAll();
  arrive("gowun-dodum");
  await vi.waitFor(() => expect(held).toHaveLength(4));
  arrive("gowun-dodum");
  await chosen;
  expect(kept()).toHaveLength(2);
});

it("데스크톱 앱은 캐시에 담지 못하는 주소에서도 글꼴을 바꾼다", async () => {
  vi.stubGlobal("isTauri", true);
  const refuse = async () => {
    throw new TypeError("Request url is not HTTP/HTTPS");
  };
  vi.stubGlobal("caches", { open: async () => ({ match: refuse, put: refuse, keys: async () => [] }) });
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: {} });
  const { chooseFont } = await load();
  const chosen = chooseFont("noto-serif-kr");
  await vi.waitFor(() => expect(held).toHaveLength(2));
  arrive("noto-serif-kr");
  await chosen;
  expect(FONT_SANS()).toMatch(/^"Noto Serif KR"/u);
});

it("모르는 값이 남아 있으면 기본 글꼴과 크기로 켜진다", async () => {
  localStorage.setItem("zk-note.theme", "sepia");
  localStorage.setItem("zk-note.font", "toString");
  localStorage.setItem("zk-note.text-size", "huge");
  localStorage.setItem("zk-note.code-font", "pen");
  localStorage.setItem("zk-note.line-height", "2");
  const { APPLY_APPEARANCE, useAppearance } = await load();
  // biome-ignore lint/nursery/noImpliedEval: The page has this script as text in its <head>, and it is run here as it is there.
  new Function(APPLY_APPEARANCE)();
  expect(document.documentElement.getAttribute("style")).toBeNull();
  expect(renderHook(useAppearance).result.current).toMatchObject({
    theme: "system",
    fonts: { text: "pretendard", code: "jetbrains-mono" },
    textSize: "normal",
    lineHeight: "normal",
  });
});
