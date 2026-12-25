/**
 * Vitest configuration — separate from vite.config.ts to avoid pulling in the
 * `@tanstack/react-start` plugin, which generates server/router artefacts and
 * is incompatible with the Vitest test runner.
 *
 * Five projects, one runner (`pnpm test` runs all):
 *  - `src`    — React code in a happy-dom browser-like environment.
 *  - `convex` — backend functions against convex-test's in-memory backend,
 *               in the edge-runtime environment the Convex guidelines require
 *               (convex/_generated/ai/guidelines.md).
 *  - `release` — what decides on a desktop release, in Node.
 *  - `backup` — the daily backup of prod, in Node.
 *  - `githooks` — commits made through the commit hook, in Node.
 */

import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

/** Ends one that hangs. A test that takes a second alone may take many on a busy computer. */
const testTimeout = 60_000;

export default defineConfig({
  test: {
    projects: [
      {
        plugins: [react()],
        resolve: {
          alias: {
            "~": resolve(import.meta.dirname, "./src"),
          },
        },
        test: {
          name: "src",
          testTimeout,
          environment: "happy-dom",
          globals: false,
          include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
          // Fills happy-dom's missing localStorage, which ConvexAuthProvider
          // requires to mount at all. See the file for why it lives here
          // rather than in the app.
          setupFiles: ["./src/test-setup.ts"],
          // A zone ahead of UTC, so a test of the 사용자's local date can
          // tell it apart from the UTC date (src/lib/local-date.ts).
          env: { TZ: "Asia/Seoul" },
        },
      },
      {
        test: {
          name: "convex",
          testTimeout,
          environment: "edge-runtime",
          globals: false,
          include: ["convex/**/*.test.ts"],
          // These hold shared setup, not suites. They carry the
          // .test.ts name so Convex keeps it out of the deployment bundle
          // (see the files' own headers); excluding them here stops the runner
          // failing on a file with no tests in it.
          exclude: ["convex/fixtures.test.ts", "convex/push.fixtures.test.ts"],
        },
      },
      { test: { name: "release", testTimeout, environment: "node", globals: false, include: ["release/**/*.test.ts"] } },
      { test: { name: "backup", testTimeout, environment: "node", globals: false, include: ["backup/**/*.test.ts"] } },
      { test: { name: "githooks", testTimeout, environment: "node", globals: false, include: [".githooks/**/*.test.ts"] } },
    ],
  },
});
