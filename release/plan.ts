/**
 * Picks the commit of main to build the desktop app from, if there is one (ADR-0006). `.github/workflows/release.yml`
 * asks each time CI ends on main, whichever commit it ended for: the answer depends on what is there now alone, so runs
 * that are repeated, late or dropped do no harm.
 */

import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { git, versionOf } from "./version.ts";

export interface CiRun {
  headSha: string;
  status: string;
  conclusion: string;
}

export type Pick = { build: string } | { nothing: string };

/** `commits` of main, the newest first. */
export function pickCommit(commits: string[], runs: CiRun[]): Pick {
  for (const commit of commits) {
    const run = runs.find(({ headSha }) => headSha === commit);
    // One pushed together with a later one has none.
    if (run === undefined) continue;
    if (run.status !== "completed") return { nothing: `${commit} 의 CI 가 아직 돌고 있다. 끝나면 다시 고른다.` };
    if (run.conclusion === "success") return { build: commit };
  }
  return { nothing: "CI 를 통과한 커밋이 없다." };
}

/** What the app is not made of. Anything else that changed, a new directory too, is worth a version. */
const NOT_IN_THE_APP = [
  "docs",
  "e2e",
  "design",
  "biome",
  "release/plan.ts",
  "release/publish.sh",
  ".github/workflows/ci.yml",
  ".impeccable",
  "*.md",
  "*.test.ts",
  "*.test.tsx",
  "biome.json",
  "vercel.json",
  "playwright.config.ts",
  "vitest.config.ts",
];

export function changesApp(from: string, to: string, cwd?: string): boolean {
  const others = NOT_IN_THE_APP.map((path) => `:(exclude)${path}`);
  return git(["diff", "--name-only", from, to, "--", ".", ...others], cwd) !== "";
}

/** Whether version `a` comes after `b`. */
export function isAfter(a: string, b: string): boolean {
  return a.localeCompare(b, "en", { numeric: true }) > 0;
}

function plan(): { sha: string; version: string } | { nothing: string } {
  const list = ["run", "list", "--workflow", "ci.yml", "--branch", "main", "--event", "push", "--limit", "50"];
  const runs = JSON.parse(
    execFileSync("gh", [...list, "--json", "headSha,status,conclusion"], { encoding: "utf8" }),
  ) as CiRun[];
  const pick = pickCommit(git(["rev-list", "--first-parent", "--max-count=50", "origin/main"]).split("\n"), runs);
  if ("nothing" in pick) return pick;

  const version = versionOf(pick.build);
  const [released] = git(["tag", "--list", "v*", "--sort=-version:refname"]).split("\n");
  if (!isAfter(version, released.slice(1))) return { nothing: `${released} 이 이미 나갔다. 고른 것은 ${version} 이다.` };
  if (!changesApp(released, pick.build)) return { nothing: `${released} 뒤로 앱에 들어가는 것이 바뀌지 않았다.` };
  return { sha: pick.build, version };
}

if (import.meta.main) {
  const result = plan();
  console.log(result);
  if ("sha" in result) appendFileSync(process.env.GITHUB_OUTPUT!, `sha=${result.sha}\nversion=${result.version}\n`);
}
