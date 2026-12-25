import type { BuildInfo } from "../../release/build-info.ts";

export type { BuildInfo };

/** Which build this page is, as `release/build-info.ts` wrote into it. Read before React takes over <head>. Null on the dev server. */
export const BUILD_INFO: BuildInfo | null = read();

function read(): BuildInfo | null {
  if (typeof document === "undefined") {
    return null;
  }
  const written = document.querySelector<HTMLMetaElement>('meta[name="zk-note-build"]')?.content;
  return written ? (JSON.parse(decodeURIComponent(written)) as BuildInfo) : null;
}
