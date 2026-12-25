import process from "node:process";
import { defineConfig } from "@playwright/test";
import { SETS_VARIABLES } from "./e2e/variables.ts";

/** Browser tests against a Convex backend on this machine: docs/agents/e2e.md. */
export default defineConfig({
  testDir: "e2e",
  outputDir: ".e2e/results",
  globalSetup: "./e2e/local-stack.ts",
  fullyParallel: true,
  workers: 2,
  projects: [
    { ...SETS_VARIABLES, workers: 1 },
    { name: "나머지", testIgnore: SETS_VARIABLES.testMatch },
  ],
  forbidOnly: Boolean(process.env.CI),
  timeout: 60_000,
  // Coming back from a cut takes the app several waits of its own.
  expect: { timeout: 15_000 },
  use: { browserName: "chromium", trace: "retain-on-failure" },
});
