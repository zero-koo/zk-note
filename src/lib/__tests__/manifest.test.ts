/** What the browser reads to install the app, and what Vercel serves. */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import vercel from "../../../vercel.json";

const at = (path: string) => resolve(__dirname, "../../..", path);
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

  it("names icons that are there, in the size it says", () => {
    for (const { src, sizes } of manifest.icons) expect(sizeOf(at(`public${src}`))).toBe(sizes);
  });
});

it("draws the iPad's startup images in the screen's own pixels", () => {
  for (const [width, height] of [[834, 1194], [834, 1210]]) {
    for (const scheme of ["light", "dark"]) {
      const image = (orientation: string) => at(`public/startup/${width}x${height}-${orientation}-${scheme}.png`);
      expect(existsSync(image("portrait"))).toBe(true);
      expect(sizeOf(image("portrait"))).toBe(`${width * 2}x${height * 2}`);
      expect(sizeOf(image("landscape"))).toBe(`${height * 2}x${width * 2}`);
    }
  }
});

it("answers a missing file of an old version with an error, not with the page", () => {
  const [{ source }] = vercel.rewrites;
  const isPage = (path: string) => new RegExp(`^${source}$`).test(path);
  expect(isPage("/assets/index-gone.js")).toBe(false);
  for (const path of ["/", "/tasks/abc", "/auth/callback"]) expect(isPage(path)).toBe(true);
});
