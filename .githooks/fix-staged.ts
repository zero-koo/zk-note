/**
 * 커밋에 담긴 파일을 Biome 으로 고치고, 고칠 수 없는 문제가 있으면 커밋을 막는다(ADR-0051).
 *
 * 작업 폴더가 아니라 인덱스를 본다. 인덱스를 임시 폴더에 풀어 거기서 고치므로, 스테이지하지 않은 변경은 섞이지
 * 않는다. 고친 것은 모두 통과한 뒤에 인덱스와 작업 폴더에 옮긴다. 막힌 커밋은 아무것도 바꾸지 않는다.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import process from "node:process";

const READ_BY_BIOME = /\.(?:[cm]?[jt]sx?|jsonc?|css|html|svg|ya?ml|webmanifest|grit)$/u;
const REGULAR_FILE = /^100/u;

const git = (args: string[], input?: string) =>
  execFileSync("git", args, { encoding: "utf8", input, maxBuffer: Number.POSITIVE_INFINITY });
const listed = (text: string) => text.split("\0").filter((path) => path !== "");

interface Staged {
  mode: string;
  path: string;
}

interface Unpacked extends Staged {
  before: Buffer;
}

function stagedFiles(): Staged[] {
  const changed = listed(git(["diff", "--cached", "--name-only", "--no-renames", "--diff-filter=ACM", "-z"])).filter((path) =>
    READ_BY_BIOME.test(path),
  );
  if (changed.length === 0) {
    return [];
  }
  return listed(git(["--literal-pathspecs", "ls-files", "--stage", "-z", "--", ...changed]))
    .map((line) => ({ mode: line.slice(0, 6), path: line.slice(line.indexOf("\t") + 1) }))
    .filter(({ mode }) => REGULAR_FILE.test(mode));
}

/** 빠진 의존성이 있으면 알린다. */
function isInstalled(names: string[]): boolean {
  const missing = names.filter((name) => !existsSync(join("node_modules", name)));
  if (missing.length > 0) {
    console.error(
      `커밋 훅: 설치되지 않은 의존성이 있어 커밋하지 않았습니다(${missing.join(", ")}). 설치하는 중이면 끝난 뒤에 다시 커밋하세요. 아니면 pnpm install 을 돌리고, 의존성을 뺐으면 package.json 도 함께 담으세요.`,
    );
  }
  return missing.length === 0;
}

/**
 * 패키지마다 pnpm 이 한 것과 같은 상대 경로로 링크한다. 패키지를 절대 경로로 링크하면 Biome 이 타입을 읽지 못해, 타입을 보는
 * 규칙이 조용히 덜 잡는다.
 */
function linkModules(copy: string, names: string[]): void {
  const modules = join(copy, "node_modules");
  mkdirSync(modules);
  symlinkSync(resolve("node_modules/.pnpm"), join(modules, ".pnpm"));
  for (const name of names) {
    mkdirSync(dirname(join(modules, name)), { recursive: true });
    symlinkSync(readlinkSync(join("node_modules", name)), join(modules, name));
  }
}

/** 인덱스의 `path` 를 임시 폴더의 고친 것으로 바꾼다. */
function stage(files: Staged[], copy: string): void {
  const lines = files.map(({ mode, path }) => {
    const hash = git(["hash-object", "-w", "--no-filters", "--", join(copy, path)]).trim();
    return `${mode} ${hash}\t${path}\0`;
  });
  git(["update-index", "-z", "--index-info"], lines.join(""));
  // `git commit <파일>` 은 임시 인덱스로 커밋하고, 커밋한 뒤에는 미리 적어 둔 index.lock 을 인덱스로 쓴다.
  if (basename(process.env.GIT_INDEX_FILE ?? "").startsWith("next-index-")) {
    const index = join(git(["rev-parse", "--absolute-git-dir"]).trim(), "index.lock");
    execFileSync("git", ["update-index", "-z", "--index-info"], {
      input: lines.join(""),
      env: { ...process.env, GIT_INDEX_FILE: index },
    });
  }
}

/** 작업 폴더의 파일에도 고친 것을 옮긴다. 스테이지하지 않은 변경이 있으면 합치고, 겹치면 그대로 둔다. */
function bringToWorkTree(path: string, before: Buffer, copy: string): void {
  if (!existsSync(path)) {
    return;
  }
  if (readFileSync(path).equals(before)) {
    writeFileSync(path, readFileSync(join(copy, path)));
    return;
  }
  const base = `${join(copy, path)}.staged`;
  writeFileSync(base, before);
  const merged = spawnSync("git", ["merge-file", "-p", path, base, join(copy, path)], {
    maxBuffer: Number.POSITIVE_INFINITY,
  });
  if (merged.status === 0) {
    writeFileSync(path, merged.stdout);
  }
}

function run(copy: string): number {
  const staged = stagedFiles();
  if (staged.length === 0) {
    return 0;
  }
  // 순환 import 처럼 다른 파일까지 보는 규칙이 있어, 커밋될 레포 전체를 푼다.
  git(["checkout-index", "--all", "--force", `--prefix=${copy}/`]);
  const { dependencies, devDependencies } = JSON.parse(readFileSync(join(copy, "package.json"), "utf8"));
  const names = Object.keys({ ...dependencies, ...devDependencies });
  if (!isInstalled(names)) {
    return 1;
  }
  linkModules(copy, names);
  const files: Unpacked[] = staged.map((file) => ({ ...file, before: readFileSync(join(copy, file.path)) }));
  const { status } = spawnSync(
    process.execPath,
    [resolve("biome/strict.mjs"), "check", "--write", "--no-errors-on-unmatched", ...files.map(({ path }) => `./${path}`)],
    { cwd: copy, stdio: ["ignore", "ignore", "inherit"] },
  );
  if (status !== 0) {
    console.error("커밋 훅: 저절로 고칠 수 없는 문제가 있어 커밋하지 않았습니다. 고친 뒤 다시 커밋하세요.");
    return 1;
  }
  // 그사이 설치를 시작했으면 타입을 읽지 못하고 통과했을 수 있다.
  if (!isInstalled(names)) {
    return 1;
  }

  const fixed = files.filter(({ path, before }) => !before.equals(readFileSync(join(copy, path))));
  if (fixed.length > 0) {
    stage(fixed, copy);
    for (const { path, before } of fixed) {
      bringToWorkTree(path, before, copy);
    }
    console.error(`커밋 훅: ${fixed.length}개 파일을 고쳐 담았습니다.`);
  }
  return 0;
}

const folder = mkdtempSync(join(tmpdir(), "zk-note-commit-"));
try {
  process.exitCode = run(folder);
} finally {
  rmSync(folder, { recursive: true, force: true });
}
