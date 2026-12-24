import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { transformWithEsbuild, type Plugin } from "vite";

/** The files of the build in `dir` that the app needs to open. */
function shellOf(dir: string): { version: string; assets: string[] } {
  const assets = readdirSync(join(dir, "assets")).sort().map((file) => `/assets/${file}`);
  // The page has the time of its build in it, and does not count: building the same again is no new version.
  const version = createHash("sha256").update(source("worker.ts")).update(assets.join()).digest("hex").slice(0, 16);
  return { version, assets };
}

/** Writes /sw.js for the build in `dir`. */
export async function writeServiceWorker(dir: string, { off }: { off: boolean }): Promise<void> {
  const file = off ? "off.ts" : "worker.ts";
  const { code } = await transformWithEsbuild(source(file), file, {
    target: "es2022",
    define: { __SHELL__: JSON.stringify(shellOf(dir)) },
    tsconfigRaw: {},
    sourcemap: false,
  });
  writeFileSync(join(dir, "sw.js"), code.replace(/export\s*\{\s*\};?/, ""));
}

const source = (file: string) => readFileSync(join(import.meta.dirname, file), "utf8");

export function serviceWorker(): Plugin {
  return {
    name: "zk-note:service-worker",
    apply: "build",
    buildApp: {
      order: "post",
      handler: (builder) =>
        writeServiceWorker(builder.environments.client.config.build.outDir, {
          off: process.env.SERVICE_WORKER === "off",
        }),
    },
  };
}
