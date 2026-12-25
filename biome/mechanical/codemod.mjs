// 진단의 자리를 읽어, Biome 이 스스로 고치지 않지만 답이 하나인 것을 고친다. 바뀐 것이 없을 때까지 다시 부른다.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";

const ts = createRequire(process.cwd() + "/package.json")("typescript");
const RULES = {
  "style/useGlobalThis": globalThisFor,
  "suspicious/noLeakedRender": ternary,
  "suspicious/noReturnAssign": block,
  "complexity/noCommaOperator": comma,
  "correctness/noVoidTypeReturn": voidReturn,
  "style/noIncrementDecrement": increment,
};
const only = process.argv[2] ? { [process.argv[2]]: RULES[process.argv[2]] } : RULES;
function up(node, is) {
  while (node && !is(node)) node = node.parent;
  return node;
}
function globalThisFor(node, text) {
  return ts.isIdentifier(node) && /^(window|global|self)$/.test(node.text)
    ? [
        node,
        // 서비스 워커에는 `window` 가 없다. `self` 는 그대로 `globalThis` 다.
        node.text === "self" || (ts.isPropertyAccessExpression(node.parent) && node.parent.expression === node)
          ? "globalThis"
          : "globalThis.window",
      ]
    : null;
}
function strip(node) {
  while (ts.isParenthesizedExpression(node)) node = node.expression;
  return node;
}
function ternary(node, text) {
  let and = up(node, (n) => ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken);
  while (and && ts.isBinaryExpression(and.parent) && and.parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken)
    and = and.parent;
  if (!and || !ts.isJsxExpression(and.parent)) return null;
  return [and, `${text(and.left)} ? ${text(and.right)} : null`];
}
function assigned(body) {
  const e = strip(body);
  return ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.EqualsToken ? e : null;
}
function block(node, text) {
  const fn = up(node, (n) => ts.isArrowFunction(n));
  if (!fn || ts.isBlock(fn.body)) return null;
  // 돌려준 값을 쓰는 곳이면 뜻이 바뀐다. 쓰지 않는 것이 분명한 자리만 고친다.
  const at = fn.parent;
  const isDropped =
    ts.isJsxExpression(at) ||
    (ts.isNewExpression(at) && at.expression.getText() === "Promise") ||
    (ts.isCallExpression(at) && /addEventListener$/.test(at.expression.getText()));
  if (!isDropped) return null;
  const body = strip(fn.body);
  const e = ts.isVoidExpression(body) ? assigned(body.expression) : assigned(body);
  return e && !assigned(e.right) ? [fn.body, `{ ${text(e)}; }`] : null;
}
function comma(node, text) {
  const fn = up(node, (n) => ts.isArrowFunction(n));
  if (!fn || ts.isBlock(fn.body)) return null;
  const e = strip(fn.body);
  if (!ts.isBinaryExpression(e) || e.operatorToken.kind !== ts.SyntaxKind.CommaToken) return null;
  const parts = [];
  let at = e;
  while (ts.isBinaryExpression(at) && at.operatorToken.kind === ts.SyntaxKind.CommaToken) {
    parts.unshift(at.right);
    at = at.left;
  }
  parts.unshift(at);
  return [
    fn.body,
    `{ ${parts
      .slice(0, -1)
      .map((p) => text(strip(p)) + ";")
      .join(" ")} return ${text(parts.at(-1))}; }`,
  ];
}
function voidReturn(node, text) {
  const back = up(node, (n) => ts.isReturnStatement(n) || ts.isFunctionLike(n));
  if (!back || !ts.isReturnStatement(back) || !back.expression) return null;
  const one = `${text(back.expression)};`;
  const block = back.parent;
  const isLast = ts.isBlock(block) && block.statements.at(-1) === back && ts.isFunctionLike(block.parent);
  if (isLast) return [back, one];
  return [back, ts.isBlock(block) || ts.isCaseClause(block) ? `${one} return;` : `{ ${one} return; }`];
}
function increment(node, text) {
  const u = up(
    node,
    (n) =>
      ts.isPostfixUnaryExpression(n) ||
      (ts.isPrefixUnaryExpression(n) && [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(n.operator)),
  );
  if (!u) return null;
  const p = u.parent;
  const isDropped = ts.isExpressionStatement(p) || (ts.isForStatement(p) && p.incrementor === u);
  const to = `${text(u.operand)} ${u.operator === ts.SyntaxKind.PlusPlusToken ? "+=" : "-="} 1`;
  return isDropped ? [u, to] : null;
}
let changed = 0;
for (const [rule, fix] of Object.entries(only)) {
  const r = spawnSync("pnpm", ["exec", "biome", "lint", `--only=${rule}`, "--reporter=json", "--max-diagnostics=none"], {
    encoding: "utf8",
    maxBuffer: 1e10,
  });
  const { diagnostics } = JSON.parse(r.stdout.slice(r.stdout.indexOf("{")));
  const files = Map.groupBy(diagnostics, (d) => d.location.path);
  let left = 0;
  for (const [path, found] of files) {
    const src = fs.readFileSync(path, "utf8");
    const file = ts.createSourceFile(
      path,
      src,
      ts.ScriptTarget.Latest,
      true,
      path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    const text = (n) => src.slice(n.getStart(file), n.end);
    const edits = [];
    for (const { location } of found) {
      const line = src.split("\n")[location.start.line - 1];
      const column = Buffer.from(line)
        .subarray(0, location.start.column - 1)
        .toString().length;
      let pos = file.getPositionOfLineAndCharacter(location.start.line - 1, Math.min(location.start.column - 1, line.length));
      const at = ts.getTokenAtPosition ? ts.getTokenAtPosition(file, pos) : find(file, pos);
      const edit = fix(at, text);
      if (!edit) {
        left++;
        continue;
      }
      const [node, to] = edit;
      if (!edits.some((e) => e[0] < node.end && node.getStart(file) < e[1])) edits.push([node.getStart(file), node.end, to]);
    }
    let out = src;
    for (const [a, b, to] of edits.sort((x, y) => y[0] - x[0])) out = out.slice(0, a) + to + out.slice(b);
    if (out !== src) {
      fs.writeFileSync(path, out);
      changed += edits.length;
    }
  }
  console.log(rule, diagnostics.length, "left", left);
}
function find(file, pos) {
  let at = file;
  for (;;) {
    const next = ts.forEachChild(at, (c) => (c.getStart(file) <= pos && pos < c.end ? c : undefined));
    if (!next) return at;
    at = next;
  }
}
process.exitCode = changed ? 1 : 0;
