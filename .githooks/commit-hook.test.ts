/** 훅을 깐 레포에 실제로 커밋해 본다(ADR-0051). */

import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { devNull, tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import process from "node:process";
import { afterEach, beforeEach, expect, it } from "vitest";

const NEEDED = [".githooks", ".gitignore", "biome", "biome.json", "package.json"];
/** 이 컴퓨터의 git 설정과 훅 템플릿, 이 테스트를 부른 git 의 환경이 섞이지 않게 한다. */
const ENV = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== "CI" && !name.startsWith("GIT_"))),
  GIT_CONFIG_GLOBAL: devNull,
  GIT_CONFIG_SYSTEM: devNull,
};
const OWN_CHECK = '#!/bin/sh\n! git diff --cached | grep -q "MY SECRET"\n';

const STORE = realpathSync("node_modules/.pnpm");
/**
 * 의존성이 STORE 의 어디에 있는지. node_modules 의 링크는 여기서 한 번만 읽는다. 다른 `pnpm <명령>` 이
 * 의존성을 다시 설치하면 그 링크가 모두 지워졌다 만들어지고, 그동안 Biome 은 패키지의 타입을 읽지 못한다(zk-note#198).
 */
const { dependencies, devDependencies } = JSON.parse(readFileSync("package.json", "utf8"));
const PACKAGES = Object.keys({ ...dependencies, ...devDependencies }).map((name) => ({
  name,
  place: relative(STORE, realpathSync(join("node_modules", name))),
}));

let repo: string;

function run(command: string, ...args: string[]) {
  const { status, stdout, stderr } = spawnSync(command, args, { cwd: repo, env: ENV, encoding: "utf8" });
  return { isDone: status === 0, stdout, said: stdout + stderr };
}
const git = (...args: string[]) => run("git", "-c", "user.name=t", "-c", "user.email=t@example.com", ...args);
const install = () => run(process.execPath, ".githooks/install.mjs");
const put = (path: string, text: string) => writeFileSync(join(repo, path), text);
const inWorkTree = (path: string) => readFileSync(join(repo, path), "utf8");
const committed = (path: string) => git("show", `HEAD:${path}`).stdout;

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "commit-hook-"));
  for (const path of NEEDED) {
    cpSync(path, join(repo, path), { recursive: true });
  }
  const modules = join(repo, "node_modules");
  mkdirSync(modules);
  symlinkSync(STORE, join(modules, ".pnpm"));
  for (const { name, place } of PACKAGES) {
    const folder = dirname(join(modules, name));
    mkdirSync(folder, { recursive: true });
    // pnpm 의 것처럼 상대 경로여야 한다. 절대 경로로 .pnpm 을 가리키면 Biome 이 타입을 읽지 못한다.
    symlinkSync(relative(folder, join(modules, ".pnpm", place)), join(modules, name));
  }
  git("init", "-q");
  writeFileSync(join(repo, ".git/hooks/pre-commit"), OWN_CHECK, { mode: 0o755 });
  install();
  put("list.ts", "export const one = 1;\n\nexport const two = 2;\n\nexport const three = 3;\n");
  git("add", ".");
  git("commit", "-q", "--no-verify", "-m", "처음");
});

afterEach(() => rmSync(repo, { recursive: true, force: true }));

it("커밋에 담긴 파일을 포맷하고 import 를 정렬한다", () => {
  put(
    ".githooks/a.ts",
    'import { join } from "node:path"\nimport { cpus } from "node:os"\nexport const all = [join("a"),   cpus()]\n',
  );
  git("add", ".githooks/a.ts");
  expect(git("commit", "-m", "고침").isDone).toBe(true);
  expect(committed(".githooks/a.ts")).toBe(
    'import { cpus } from "node:os";\nimport { join } from "node:path";\nexport const all = [join("a"), cpus()];\n',
  );
  expect(git("status", "--porcelain").stdout).toBe("");
});

it("고칠 수 없는 문제가 있으면 막고, 아무것도 바꾸지 않는다", () => {
  const text = "export const same = (value: any) =>   value;\n";
  put("a.ts", text);
  git("add", "a.ts");
  const { isDone, said } = git("commit", "-m", "막힘");
  expect(isDone).toBe(false);
  expect(said).toContain("noExplicitAny");
  expect(inWorkTree("a.ts")).toBe(text);
  expect(git("show", ":a.ts").stdout).toBe(text);
});

it("정보 등급의 규칙도 막는다", () => {
  put("a b.ts", "export const one = 1;\n");
  git("add", "a b.ts");
  const { isDone, said } = git("commit", "-m", "막힘");
  expect(isDone).toBe(false);
  expect(said).toContain("useFilenamingConvention");
});

it("패키지의 타입을 읽어야 아는 문제도 막는다", () => {
  put(
    "a.ts",
    `import { useNavigate } from "@tanstack/react-router";

export function useGo() {
  const navigate = useNavigate();
  return () => {
    navigate({ to: "/" });
  };
}
`,
  );
  git("add", "a.ts");
  const { isDone, said } = git("commit", "-m", "막힘");
  expect(isDone).toBe(false);
  expect(said).toContain("noFloatingPromises");
});

it("스코프가 없는 패키지의 타입도 읽는다", () => {
  put(
    "a.ts",
    `import { ConvexClient } from "convex/browser";

export function stop(url: string) {
  const client = new ConvexClient(url);
  client.close();
}
`,
  );
  git("add", "a.ts");
  const { isDone, said } = git("commit", "-m", "막힘");
  expect(isDone).toBe(false);
  expect(said).toContain("noFloatingPromises");
});

it.each(["convex", "@biomejs/biome"])("의존성을 다시 설치하는 중이라 %s 가 없으면 막는다", (name) => {
  rmSync(join(repo, "node_modules", name));
  put("list.ts", "export const one = 10;\n");
  git("add", "list.ts");
  const { isDone, said } = git("commit", "-m", "막힘");
  expect(isDone).toBe(false);
  expect(said).toContain("pnpm install");
});

it("커밋할 package.json 에 더한 의존성을 설치하지 않았으면 막는다", () => {
  const before = inWorkTree("package.json");
  put("package.json", before.replace('"dependencies": {', '"dependencies": {\n    "not-installed": "1.0.0",'));
  git("add", "package.json");
  put("package.json", before);
  const { isDone, said } = git("commit", "-m", "막힘");
  expect(isDone).toBe(false);
  expect(said).toContain("not-installed");
});

it("설치하지 않은 워크트리의 커밋은 알리고 지나간다", () => {
  rmSync(join(repo, "node_modules"), { recursive: true });
  put("list.ts", "export const   one = 10;\n");
  git("add", "list.ts");
  const { isDone, said } = git("commit", "-m", "지나감");
  expect(isDone).toBe(true);
  expect(said).toContain("건너뜁니다");
});

it("일부만 스테이지한 파일의 나머지 변경은 커밋에 섞이지 않고 남는다", () => {
  put("list.ts", inWorkTree("list.ts").replace("one = 1", "one   =   10"));
  git("add", "list.ts");
  put("list.ts", inWorkTree("list.ts").replace("three = 3", "three = 33"));
  expect(git("commit", "-m", "일부").isDone).toBe(true);
  expect(committed("list.ts")).toBe("export const one = 10;\n\nexport const two = 2;\n\nexport const three = 3;\n");
  expect(inWorkTree("list.ts")).toBe("export const one = 10;\n\nexport const two = 2;\n\nexport const three = 33;\n");
});

it("스테이지한 줄을 또 고쳤으면 작업 폴더의 파일을 그대로 둔다", () => {
  put("list.ts", inWorkTree("list.ts").replace("two = 2", "two   = 20"));
  git("add", "list.ts");
  const mine = inWorkTree("list.ts").replace("two   = 20", "two   = 222");
  put("list.ts", mine);
  expect(git("commit", "-m", "겹침").isDone).toBe(true);
  expect(committed("list.ts")).toContain("two = 20;");
  expect(inWorkTree("list.ts")).toBe(mine);
});

it("파일을 골라 커밋해도 고친 것이 인덱스에 남는다", () => {
  put("list.ts", inWorkTree("list.ts").replace("two = 2", "two   = 20"));
  expect(git("commit", "-m", "하나만", "--", "list.ts").isDone).toBe(true);
  expect(committed("list.ts")).toContain("two = 20;");
  expect(git("status", "--porcelain").stdout).toBe("");
});

it("이미 있던 훅은 그대로 돌고, 다시 설치해도 줄이 늘지 않는다", () => {
  const hook = inWorkTree(".git/hooks/pre-commit");
  install();
  expect(inWorkTree(".git/hooks/pre-commit")).toBe(hook);
  put("a.ts", 'export const text = "MY SECRET";\n');
  git("add", "a.ts");
  expect(git("commit", "-m", "비밀").isDone).toBe(false);
});

it("훅이 없는 브랜치에서도 이미 있던 훅만 돌고 커밋된다", () => {
  git("rm", "-rq", ".githooks");
  git("commit", "-q", "--no-verify", "-m", "옛 브랜치");
  appendFileSync(join(repo, "list.ts"), "export const   four = 4;\n");
  expect(git("commit", "-am", "옛 방식").isDone).toBe(true);
  expect(committed("list.ts")).toContain("const   four");
  put("list.ts", "// MY SECRET\n");
  expect(git("commit", "-am", "비밀").isDone).toBe(false);
});

/** `text` 가 있던 훅일 때의 설치. 알린 말을 준다. */
function installOver(text: string): string {
  put(".git/hooks/pre-commit", text);
  return install().said;
}

it("core.hooksPath 를 정해 두었으면 건드리지 않고 알린다", () => {
  git("config", "core.hooksPath", "elsewhere");
  expect(installOver(OWN_CHECK)).toContain("elsewhere");
  expect(inWorkTree(".git/hooks/pre-commit")).toBe(OWN_CHECK);
});

it("셸 스크립트가 아닌 훅은 건드리지 않고 알린다", () => {
  const theirs = "#!/usr/bin/env python3\n";
  expect(installOver(theirs)).toContain("셸 스크립트가 아닙니다");
  expect(inWorkTree(".git/hooks/pre-commit")).toBe(theirs);
});

it("다음 훅을 이어 부르는 훅은 그대로 두고, 부르는 자리에 깐다", () => {
  const theirs = '#!/bin/sh\n[ ! -x "$0.chained" ] || exec "$0.chained" "$@"\n';
  installOver(theirs);
  expect(inWorkTree(".git/hooks/pre-commit")).toBe(theirs);
  put("list.ts", inWorkTree("list.ts").replace("two = 2", "two   = 20"));
  expect(git("commit", "-am", "이어 부름").isDone).toBe(true);
  expect(committed("list.ts")).toContain("two = 20;");
});
