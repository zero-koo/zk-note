/**
 * What CI and the commit hook refuse, asked of Biome itself with this repo's settings:
 * a query past the cache whose call does not say why (ADR-0025,
 * biome/no-uncached-query.grit), a hook that leaves out a dependency, and
 * imports out of order.
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const PAST_CACHE = [
  'import { useQuery } from "convex/react";',
  "import { useQuery } from 'convex/react';",
  'import { useMutation, useQuery as q } from "convex/react";',
  'import { usePaginatedQuery } from "convex/react";',
  'import * as convex from "convex/react";',
  'import convex from "convex/react";',
  'export { useQuery } from "convex/react";',
  'export * from "convex/react";',
  'const { useQuery } = await import("convex/react");',
  "useConvex().watchQuery(q, {}).onUpdate(f);",
  "client?.watchQuery(q, {});",
  "const value = useUncachedQuery(q, {});",
  "const value = useUncachedQuery<typeof q>(q, {});",
  "const value = cache.useUncachedQuery(q, {});",
  'import { useUncachedQuery as read } from "~/lib/query-cache";',
];
const ALLOWED = [
  'import { useMutation, type ConvexReactClient } from "convex/react";',
  'import { useMutation as change, ConvexReactClient } from "convex/react";',
  'import type { ConvexReactClient } from "convex/react";',
  'export type { ConvexReactClient } from "convex/react";',
  'import { useQuery, useUncachedQuery } from "~/lib/query-cache";',
];
const IGNORE = "// biome-ignore lint/plugin/no-uncached-query";
const CALL = "const value = useUncachedQuery(q, {});";
const effect = (deps: string) => `import { useEffect } from "react";
export function Title({ text }: { text: string }) {
  useEffect(() => {
    document.title = text;
  }, [${deps}]);
  return null;
}`;

const files: Record<string, string> = {
  ...Object.fromEntries(PAST_CACHE.map((source, i) => [`src/past-${i}.tsx`, source])),
  ...Object.fromEntries(ALLOWED.map((source, i) => [`src/allowed-${i}.tsx`, source])),
  "src/reason.tsx": `${IGNORE}: asked once a year\n${CALL}`,
  "src/no-reason.tsx": `${IGNORE}:\n${CALL}`,
  "src/__tests__/a.test.tsx": PAST_CACHE[0],
  "src/missing.tsx": effect(""),
  "src/complete.tsx": effect("text"),
  "src/unsorted.ts": 'import { b } from "~/lib/b.ts";\nimport { a } from "~/lib/a.ts";\n\nexport const all = [a, b];',
  "src/sorted.ts": 'import { a } from "~/lib/a.ts";\nimport { b } from "~/lib/b.ts";\n\nexport const all = [a, b];',
  "src/side-effects.ts": 'import "./b.css";\nimport "./a.css";',
};

const PLUGIN = "plugin";
const HOOK = "lint/correctness/useExhaustiveDependencies";
const ORDER = "assist/source/organizeImports";
let dir: string;
const found = new Map<string, string[]>();

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "lint-rules-"));
  cpSync("biome.json", join(dir, "biome.json"));
  cpSync("biome", join(dir, "biome"), { recursive: true });
  cpSync(".gitignore", join(dir, ".gitignore"));
  for (const [path, source] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), `${source}\n`);
  }
  const biome = join(process.cwd(), "node_modules/@biomejs/biome/bin/biome");
  const args = [biome, "check", "--reporter=json", "--max-diagnostics=none"];
  const { stdout, stderr } = spawnSync(process.execPath, args, { cwd: dir, encoding: "utf8" });
  if (!stdout.startsWith("{")) {
    throw new Error(stderr);
  }
  const { summary, diagnostics } = JSON.parse(stdout) as {
    summary: { unchanged: number };
    diagnostics: { category: string; severity: string; location: { path: string } }[];
  };
  expect(summary.unchanged).toBeGreaterThanOrEqual(Object.keys(files).length);
  for (const { category, severity, location } of diagnostics) {
    if (severity !== "error") {
      continue;
    }
    found.set(location.path, [...(found.get(location.path) ?? []), category]);
  }
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("a query past the cache", () => {
  it.each(PAST_CACHE.map((source, i) => [source, i]))("refuses %s", (_source, i) => {
    expect(found.get(`src/past-${i}.tsx`)).toContain(PLUGIN);
  });

  it.each(ALLOWED.map((source, i) => [source, i]))("allows %s", (_source, i) => {
    expect(found.get(`src/allowed-${i}.tsx`) ?? []).not.toContain(PLUGIN);
  });

  it("is let through by a reason, and only by a reason", () => {
    expect(found.get("src/reason.tsx") ?? []).not.toContain(PLUGIN);
    expect(found.get("src/no-reason.tsx")).toContain(PLUGIN);
  });

  it("is let through in tests", () => {
    expect(found.get("src/__tests__/a.test.tsx") ?? []).not.toContain(PLUGIN);
  });
});

it("a hook that leaves out a dependency is refused", () => {
  expect(found.get("src/missing.tsx")).toContain(HOOK);
  expect(found.get("src/complete.tsx") ?? []).not.toContain(HOOK);
});

it("imports out of order are refused, but for those whose order means something", () => {
  expect(found.get("src/unsorted.ts")).toContain(ORDER);
  expect(found.get("src/sorted.ts") ?? []).not.toContain(ORDER);
  expect(found.get("src/side-effects.ts") ?? []).not.toContain(ORDER);
});
