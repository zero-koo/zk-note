/** What the browser reads to install the app, and what Vercel serves. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import vercel from "../../../vercel.json" with { type: "json" };
import { SHARE_PATH } from "../shared.ts";
import { STARTUP_IMAGES } from "../startup-images.ts";

const at = (path: string) => resolve(import.meta.dirname, "../../..", path);
const manifest = JSON.parse(readFileSync(at("public/manifest.webmanifest"), "utf8"));
/** Width and height, from a PNG's header. */
const sizeOf = (path: string) => {
  const png = readFileSync(path);
  return `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`;
};

describe("the manifest", () => {
  it("has what Chrome asks of an app to install", () => {
    expect(manifest).toMatchObject({ id: "/", name: "ZK-Note", start_url: "/", scope: "/", display: "standalone" });
    const purposes = manifest.icons.map(({ sizes, purpose }: { sizes: string; purpose: string }) => `${sizes} ${purpose}`);
    expect(purposes).toEqual(expect.arrayContaining(["192x192 any", "512x512 any", "512x512 maskable"]));
  });

  it("has shared text sent in no address, to where the service worker takes it", () => {
    const { action, method, params } = manifest.share_target;
    expect([action, method]).toEqual([SHARE_PATH, "POST"]);
    expect(params).toEqual({ title: "title", text: "text", url: "url" });
  });

  it("names icons that are there, in the size it says", () => {
    const ofShortcuts = manifest.shortcuts.flatMap(({ icons }: { icons: object[] }) => icons);
    for (const { src, sizes } of [...manifest.icons, ...ofShortcuts]) {
      expect(sizeOf(at(`public${src}`))).toBe(sizes);
    }
  });
});

it("draws the iPad's startup images in the size the page says", () => {
  for (const { href, width, height } of STARTUP_IMAGES) {
    expect(sizeOf(at(`public${href}`))).toBe(`${width}x${height}`);
  }
});

it("answers a missing file of an old version with an error, not with the page", () => {
  const [{ source }] = vercel.rewrites;
  const isPage = (path: string) => new RegExp(`^${source}$`, "u").test(path);
  expect(isPage("/assets/index-gone.js")).toBe(false);
  for (const path of ["/", "/tasks/abc", "/auth/callback"]) {
    expect(isPage(path)).toBe(true);
  }
});
