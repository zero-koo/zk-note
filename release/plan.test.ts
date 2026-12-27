import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { changesApp, isAfter, pickCommit } from "./plan.ts";
import { git, versionOf } from "./version.ts";

/** GitHub gives a run that has not ended an empty conclusion. */
const ran = (headSha: string, conclusion: string) => ({ headSha, conclusion });

describe("the commit to build", () => {
  it("is the newest that passed CI", () => {
    expect(pickCommit(["c", "b", "a"], [ran("c", "success"), ran("b", "success"), ran("a", "success")])).toEqual({
      build: "c",
    });
  });

  it("is an earlier one when the newest failed or was cancelled", () => {
    expect(pickCommit(["c", "b", "a"], [ran("c", "failure"), ran("b", "cancelled"), ran("a", "success")])).toEqual({
      build: "a",
    });
  });

  it("is one that passed even while newer ones run and wait, so merges that keep coming do not hold the app back", () => {
    const runs = [ran("d", ""), ran("c", "cancelled"), ran("b", ""), ran("a", "success")];
    expect(pickCommit(["d", "c", "b", "a"], runs)).toEqual({ build: "a" });
  });

  it("is none while no commit has passed", () => {
    expect(pickCommit(["c", "b", "a"], [ran("c", ""), ran("b", "cancelled"), ran("a", "failure")])).toHaveProperty("nothing");
  });

  it("is never one CI did not run for", () => {
    expect(pickCommit(["b", "a"], [ran("a", "success")])).toEqual({ build: "a" });
    expect(pickCommit(["b", "a"], [ran("from-a-pull-request", "success")])).toHaveProperty("nothing");
  });
});

it("numbers compare as numbers", () => {
  expect(isAfter("0.2.160", "0.1.2")).toBe(true);
  expect(isAfter("0.2.1000", "0.2.999")).toBe(true);
  expect(isAfter("0.2.160", "0.2.160")).toBe(false);
  expect(isAfter("0.2.159", "0.2.160")).toBe(false);
});

describe("in a repository", () => {
  let dir: string;
  const run = (...args: string[]) => git(["-c", "user.name=t", "-c", "user.email=t@t", ...args], dir);
  const commit = (path: string) => {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), `${Math.random()}`);
    run("add", ".");
    run("commit", "-m", path);
    return run("rev-parse", "HEAD");
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "zk-note-release-"));
    run("init", "-b", "main");
  });
  afterEach(() => rmSync(dir, { recursive: true }));

  it("a merge raises the number by one, however many commits it brings", () => {
    const first = commit("src/a.ts");
    run("switch", "-c", "feature");
    commit("src/b.ts");
    commit("src/c.ts");
    run("switch", "main");
    run("merge", "--no-ff", "feature");
    expect(versionOf(first, dir)).toBe("0.2.1");
    expect(versionOf("HEAD", dir)).toBe("0.2.2");
  });

  it("a clone without every merge gives no number, rather than a low one", () => {
    commit("src/a.ts");
    commit("src/b.ts");
    const shallow = join(dir, "shallow");
    run("clone", "--depth", "1", `file://${dir}`, shallow);
    expect(() => versionOf("HEAD", shallow)).toThrow();
  });

  it("documents, tests and the Android app are not worth a version, and all else is", () => {
    const first = commit("src/a.ts");
    commit("docs/adr/0001.md");
    commit("src/components/README.md");
    commit("src/__tests__/a.test.tsx");
    commit("android/app/build.gradle.kts");
    commit(".github/workflows/android.yml");
    const documented = commit("e2e/a.spec.ts");
    expect(changesApp(first, documented, dir)).toBe(false);
    expect(changesApp(first, commit("somewhere-new/a.ts"), dir)).toBe(true);
  });
});

describe("publish.sh", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "zk-note-publish-"));
    for (const file of ["ZK-Note_aarch64.app.tar.gz", "ZK-Note_aarch64.app.tar.gz.sig"]) {
      writeFileSync(join(dir, file), "signed");
    }
  });
  afterEach(() => rmSync(dir, { recursive: true }));

  /** What `gh release` was called with, with `tags` out already. */
  const publish = (version: string, tags: string[]) => {
    const gh = join(dir, "gh");
    const refs = tags.map((tag) => `refs/tags/${tag}`).join("\n");
    writeFileSync(gh, `#!/bin/sh\nif [ "$1" = api ]; then echo "${refs}"; else echo "$@" >"${dir}/released"; fi\n`);
    chmodSync(gh, 0o755);
    execFileSync(resolve(import.meta.dirname, "publish.sh"), [dir], {
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: "o/r", SHA: "abc", VERSION: version },
    });
    try {
      return readFileSync(join(dir, "released"), "utf8");
    } catch {
      return null;
    }
  };

  it("puts out a version after all others, as the latest, with a manifest that points at it", () => {
    const released = publish("0.2.160", ["v0.1.2", "v0.2.99"]);
    expect(released).toContain("release create v0.2.160 --repo o/r --target abc --latest");
    expect(JSON.parse(readFileSync(join(dir, "latest.json"), "utf8"))).toMatchObject({
      version: "0.2.160",
      platforms: {
        "darwin-aarch64": {
          signature: "signed",
          url: "https://github.com/o/r/releases/download/v0.2.160/ZK-Note_aarch64.app.tar.gz",
        },
      },
    });
  });

  it("does nothing for a build that ends after a later one, or runs again", () => {
    expect(publish("0.2.16", ["v0.1.2", "v0.2.160"])).toBeNull();
    expect(publish("0.2.160", ["v0.2.99", "v0.2.160"])).toBeNull();
  });
});
