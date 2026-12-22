/**
 * Every query is cached unless its call says why not (ADR-0025). This fails
 * when app code reaches Convex's own query hooks, which cache nothing.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

const SRC = join(process.cwd(), "src");
const CACHE = "lib/query-cache.tsx";

/**
 * What app code may take from `convex/react`. An allowlist, so a query hook
 * Convex adds later is refused until someone has looked at it.
 */
const ALLOWED = new Set(["useMutation", "useAction", "useConvex", "useConvexAuth", "ConvexReactClient"]);

function uncachedReads(source: string): string[] {
  const found: string[] = [];
  const isConvexReact = (node: ts.Node | undefined) =>
    node !== undefined && ts.isStringLiteralLike(node) && node.text === "convex/react";
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && isConvexReact(node.moduleSpecifier)) {
      const clause = node.importClause;
      const names = clause?.namedBindings;
      if (clause?.isTypeOnly) return;
      if (names && ts.isNamespaceImport(names)) found.push("import *");
      if (names && ts.isNamedImports(names)) {
        for (const { isTypeOnly, propertyName, name } of names.elements) {
          const imported = (propertyName ?? name).text;
          if (!isTypeOnly && !ALLOWED.has(imported)) found.push(imported);
        }
      }
    } else if (ts.isExportDeclaration(node) && !node.isTypeOnly && isConvexReact(node.moduleSpecifier)) {
      found.push("export from");
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      isConvexReact(node.arguments[0])
    ) {
      found.push("import()");
    } else if (ts.isPropertyAccessExpression(node) && node.name.text === "watchQuery") {
      found.push("watchQuery");
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile("source.tsx", source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX));
  return found;
}

describe("queries go through ~/lib/query-cache", () => {
  it("no app file reads a query past the cache", () => {
    const files = readdirSync(SRC, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
      .map((entry) => relative(SRC, join(entry.parentPath, entry.name)))
      .filter((file) => !file.includes("__tests__") && file !== CACHE);
    expect(files.length).toBeGreaterThan(50);

    const offenders = files.flatMap((file) =>
      uncachedReads(readFileSync(join(SRC, file), "utf8")).map((name) => `src/${file}: ${name}`),
    );
    expect(
      offenders,
      'Take useQuery from "~/lib/query-cache". For a query that must not be cached use useUncachedQuery there, with the reason.',
    ).toEqual([]);
  });

  it.each([
    ['import { useQuery } from "convex/react";', ["useQuery"]],
    ['import { useMutation, useQuery as q } from "convex/react";', ["useQuery"]],
    ['import { usePaginatedQuery } from "convex/react";', ["usePaginatedQuery"]],
    ['import * as convex from "convex/react";', ["import *"]],
    ['export { useQuery } from "convex/react";', ["export from"]],
    ['const { useQuery } = await import("convex/react");', ["import()"]],
    ["useConvex().watchQuery(q, {}).onUpdate(f);", ["watchQuery"]],
    ['import { useMutation, type ConvexReactClient } from "convex/react";', []],
    ['import { useQuery } from "~/lib/query-cache";', []],
  ])("%s", (source, expected) => {
    expect(uncachedReads(source)).toEqual(expected);
  });
});
