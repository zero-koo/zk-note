import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import type { Plugin } from "vite";
import { git, versionOf } from "./version.ts";

/** What the app says of itself in 설정 (src/lib/build-info.ts). */
export interface BuildInfo {
  version?: string;
  builtAt: string;
  commit?: string;
}

const REPO = "https://github.com/zero-koo/zk-note.git";

/**
 * Writes into the page which build it is. Not into a script: the service worker takes scripts that differ for a new
 * version (service-worker/plugin.ts), and would tell of one each time the same app is deployed.
 */
export function buildInfo(): Plugin {
  return {
    name: "zk-note:build-info",
    apply: "build",
    // As TanStack Start's plugin that makes the page, which comes before it in vite.config.ts.
    enforce: "post",
    buildApp: {
      order: "post",
      handler: async (builder) => {
        const page = join(builder.environments.client.config.build.outDir, "index.html");
        const html = readFileSync(page, "utf8");
        const info: BuildInfo = {
          version: version(),
          builtAt: new Date().toISOString(),
          commit: maybe(() => git(["rev-parse", "HEAD"])),
        };
        const meta = `<meta name="zk-note-build" content="${encodeURIComponent(JSON.stringify(info))}">`;
        const written = html.replace("</head>", `${meta}</head>`);
        if (written === html) {
          throw new Error(`${page} has no </head> to write the build into.`);
        }
        writeFileSync(page, written);
      },
    },
  };
}

/** A build by hand has the number of package.json, lower than any release, so that the app moves on to the next one. */
function version(): string | undefined {
  if (process.env.APP_VERSION) {
    return process.env.APP_VERSION;
  }
  if (process.env.VERCEL) {
    return maybe(versionOnVercel);
  }
  return (JSON.parse(readFileSync(resolve(import.meta.dirname, "../package.json"), "utf8")) as { version: string }).version;
}

/** Vercel clones the last few commits only. */
function versionOnVercel(): string {
  if (git(["rev-parse", "--is-shallow-repository"]) === "true") {
    git(["fetch", "--unshallow", "--no-tags", REPO, "main"]);
  }
  return versionOf("HEAD");
}

/** The app is worth deploying without a line of 설정. */
function maybe<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch (error) {
    console.warn("빌드 정보를 읽지 못했습니다:", error);
    return undefined;
  }
}
