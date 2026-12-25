import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");

export const git = (args: string[], cwd = ROOT): string =>
  execFileSync("git", args, { cwd, encoding: "utf8", timeout: 60_000, stdio: ["ignore", "pipe", "ignore"] }).trim();

/**
 * The number of the app built from `commit` of main (ADR-0006): how many merges led to it. The same commit always gets
 * the same one, and a later commit a higher one, whatever the order they are built in.
 */
export function versionOf(commit: string, cwd = ROOT): string {
  if (git(["rev-parse", "--is-shallow-repository"], cwd) === "true") {
    throw new Error("A shallow clone does not have every merge.");
  }
  return `0.2.${git(["rev-list", "--count", "--first-parent", commit], cwd)}`;
}
