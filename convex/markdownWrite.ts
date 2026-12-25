// convex/markdownWrite.ts
//
// A body's blocks as the Markdown an agent reads (ADR-0035), so that writing
// what was read gives the same blocks. Every piece is read back as it is
// written: it goes out with no more escapes than that takes, `snake_case` and
// `zk-note#12` as they are. What Markdown has no way to say is left out, and
// `notInMarkdown` names it.
//
// The `.md` export is another writer (src/lib/editor/markdown.ts): it is for
// other apps to show and is never read back.

import { byCodeUnit } from "./codeUnitOrder.ts";
import { cellAttrs, linkAddresses, markdownToBlocks } from "./markdownRead.ts";
import { type DocNode, docText, plainCheck } from "./noteDoc.ts";

type Mark = NonNullable<DocNode["marks"]>[number];

const ADDRESS = /(?<address>https?:\/\/\S+)/u;
const CLOSING_HASHES = /(?<=^|\s)#+$/u;
const LEADING_SPACES = /^\s+/u;
const BLOCK_MARK = /^[#>+=-]/u;
const LIST_NUMBER = /^(?<number>\d+)(?<mark>[.)])/u;
const NEEDS_BRACKETS = /[\s<>()\\]|&#?\w+;/u;
const NEEDS_PAD = /^`|`$|^ .+ $/u;

/** `line` is what a list item says on its own line, when `blocks` are what is under it. */
export function blocksToMarkdown(blocks: DocNode[], line?: DocNode): string {
  let out = "";
  let last = line;
  // Two lists of a kind one after the other are one list, unless their markers differ.
  let isOtherMarker = false;
  for (const block of blocks) {
    isOtherMarker = last?.type === block.type && !isOtherMarker;
    const text = writeBlock(block, isOtherMarker);
    if (text === null) {
      continue;
    }
    if (last !== undefined) {
      out += line !== undefined && last.type === "paragraph" && followsClosely(block) ? "\n" : "\n\n";
    }
    out += text;
    last = block;
  }
  return out;
}

/** Whether a list is still one right under a paragraph's line. */
function followsClosely({ type, attrs, content }: DocNode): boolean {
  if (type !== "bulletList" && (type !== "orderedList" || (attrs?.start ?? 1) !== 1)) {
    return false;
  }
  return trimmed(content?.[0]?.content?.[0]?.content ?? []).length > 0;
}

/** A block, or `null` for one that has no text to show. */
function writeBlock(block: DocNode, isOtherMarker: boolean): string | null {
  const { type, attrs, content = [] } = block;
  switch (type) {
    case "paragraph":
      return paragraphToMarkdown(block, markdownToBlocks);
    case "heading": {
      const lead = `${"#".repeat(Number(attrs?.level ?? 1))} `;
      return `${lead}${writeInline(block, (text) => markdownToBlocks(lead + text), "<br>")}`.trimEnd();
    }
    case "blockquote":
      return blocksToMarkdown(content).replace(/^(?=(?<next>.?))/gmu, (_, next) => (next ? "> " : ">"));
    case "bulletList":
      return content.map((item) => writeItem(item, isOtherMarker ? "*" : "-", type)).join("\n");
    case "orderedList": {
      const start = Number(attrs?.start ?? 1);
      return content
        .map((item, i) => writeItem(item, `${start + i}${isOtherMarker ? ")" : "."}`, type, start + i))
        .join("\n");
    }
    case "codeBlock": {
      const code = content.map(({ text }) => text ?? "").join("");
      const longest = Math.max(2, ...(code.match(/`+/gu) ?? []).map((run) => run.length));
      const fence = "`".repeat(longest + 1);
      return `${fence}${String(attrs?.language ?? "")}\n${code === "" ? "" : `${code}\n`}${fence}`;
    }
    case "horizontalRule":
      return "---";
    case "table":
      return writeTable(block);
    case "attachment":
    case "taskList":
      return null;
    default:
      return docText({ type: "doc", content: [block] }) || null;
  }
}

/** A paragraph as Markdown `reads` takes for that paragraph alone. */
export function paragraphToMarkdown(paragraph: DocNode, reads: (markdown: string) => DocNode[]): string {
  return writeInline(paragraph, reads, "\n") || "<br>";
}

function writeItem(item: DocNode, marker: string, type: string, start?: number): string {
  const checked = plainCheck(item);
  const box = checked ? "[x] " : "[ ] ";
  const lead = `${marker} ${checked === null ? "" : box}`;
  const indented = (written: string) => lead + written.replace(/\n(?!\n|$)/gu, `\n${" ".repeat(marker.length + 1)}`);
  const [line = { type: "paragraph" }, ...under] = item.content ?? [];
  const alone: DocNode = { type, attrs: { start }, content: [{ ...item, content: [line] }] };
  const text = writeInline(line, (markdown) => markdownToBlocks(indented(markdown)), "\n", [alone]);
  const below = blocksToMarkdown(under, line);
  return indented((text || (below && "<br>")) + below).trimEnd();
}

/** Whether a table has one header row on top and one line of text in every cell, all that `|` syntax can say. */
function fitsPipes({ content: rows = [] }: DocNode): boolean {
  return rows.every(
    (row, i) =>
      row.content?.length === rows[0].content?.length &&
      row.content?.every(
        ({ type, attrs, content = [] }, column) =>
          type === (i === 0 ? "tableHeader" : "tableCell") &&
          (attrs?.colspan ?? 1) === 1 &&
          (attrs?.rowspan ?? 1) === 1 &&
          (attrs?.align ?? null) === (rows[0].content?.[column].attrs?.align ?? null) &&
          content.length === 1 &&
          content[0].type === "paragraph",
      ),
  );
}

const RULES: Record<string, string> = { left: ":--", center: ":-:", right: "--:" };

/** With `|` whatever the table: one that does not fit keeps its words and loses its shape. */
function writeTable({ content: rows = [] }: DocNode): string {
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const written = rows.map((row) => line((row.content ?? []).map(writeCell)));
  const rule = line((rows[0]?.content ?? []).map(({ attrs }) => RULES[String(attrs?.align)] ?? "---"));
  return [written[0], rule, ...written.slice(1)].join("\n");
}

function writeCell(cell: DocNode): string {
  const [first, ...rest] = cell.content ?? [];
  const isLine = rest.length === 0 && (first === undefined || first.type === "paragraph");
  const line: DocNode = isLine
    ? (first ?? { type: "paragraph" })
    : { type: "paragraph", content: [{ type: "text", text: docText(cell).replace(/\n/gu, " ") }] };
  const escaped = (text: string) => text.replace(/\|/gu, "\\|");
  const alone: DocNode = { type: "tableHeader", attrs: cellAttrs(null), content: [line] };
  const reads = (text: string) => markdownToBlocks(`| ${escaped(text)} |\n| --- |`);
  return escaped(writeInline(line, reads, "<br>", [{ type: "table", content: [{ type: "tableRow", content: [alone] }] }]));
}

/** How a line may be written, the plainest first. `isTagged` writes `<strong>` for `**`, which some spots do not take. */
const WAYS = [
  { escape: (text: string) => text, isPlain: true },
  {
    escape: (text: string) =>
      text
        .split(ADDRESS)
        .map((part, i) => (i % 2 === 1 ? part : escapeText(part)))
        .join(""),
  },
  { escape: (text: string) => escapeText(text).replace(/:\/\//gu, "\\://") },
  { escape: (text: string) => escapeText(text).replace(/:\/\//gu, "\\://"), isTagged: true },
];
interface Way {
  escape: (text: string) => string;
  isPlain?: boolean;
  isTagged?: boolean;
}

const escapeText = (text: string) =>
  text
    .replace(/&(?=#?\w+;)/gu, "&amp;")
    .replace(/[\\`*~[\]|]|!$/gu, "\\$&")
    // At the end of a heading these close it, and do not show.
    .replace(CLOSING_HASHES, "\\$&")
    // Not `\<`: a tag around this looks for its end before escapes are read.
    .replace(/<(?=[a-zA-Z/])/gu, "&lt;")
    .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, "\\_");

const escapeStart = (text: string) =>
  text
    .replace(LEADING_SPACES, (spaces) => [...spaces].map(entity).join(""))
    .replace(BLOCK_MARK, "\\$&")
    .replace(LIST_NUMBER, "$<number>\\$<mark>");

const entity = (char: string) => `&#${char.charCodeAt(0)};`;

/** What `block` holds, written the first way that `reads` gives back as `expected`. */
function writeInline(block: DocNode, reads: (markdown: string) => DocNode[], lineBreak: string, expected = [block]): string {
  const nodes = joined(trimmed(block.content ?? []));
  if (nodes.length === 0) {
    return "";
  }
  let text = "";
  for (const way of WAYS) {
    text = inlineToMarkdown(nodes, way, lineBreak);
    if (looksSame(reads(text), expected)) {
      break;
    }
  }
  return text;
}

const TAGS: Record<string, [string, string]> = {
  bold: ["**", "strong"],
  italic: ["*", "em"],
  strike: ["~~", "s"],
  underline: ["<u>", "u"],
};

function inlineToMarkdown(nodes: DocNode[], way: Way, lineBreak: string): string {
  const isBreak = (i: number) => nodes[i]?.type === "hardBreak";
  const marks = nodes.map((node) => (node.marks ?? []).filter(({ type }) => type === "link" || type in TAGS));
  for (const i of nodes.keys()) {
    if (isBreak(i)) {
      marks[i] = (marks[i - 1] ?? []).filter((mark) => has(marks[nodes.findIndex((_, j) => j > i && !isBreak(j))], mark));
    }
  }
  /** An address that is a link by itself. */
  const isAddress = ({ text }: DocNode, i: number) => {
    const link = marks[i].find(({ type }) => type === "link");
    return (
      link !== undefined &&
      link.attrs?.href === text &&
      !link.attrs?.title &&
      !has(marks[i - 1], link) &&
      !has(marks[i + 1], link)
    );
  };
  const addresses = new Set(nodes.filter(isAddress));
  nodes.forEach((node, i) => {
    if (addresses.has(node)) {
      marks[i] = marks[i].filter(({ type }) => type !== "link");
    }
  });

  let out = "";
  const open: Mark[] = [];
  const close = (kept: number) => {
    for (const mark of open.splice(kept).reverse()) {
      out += closing(mark, way);
    }
  };
  nodes.forEach((node, i) => {
    const own = marks[i];
    const ended = open.findIndex((mark) => !has(own, mark));
    close(ended === -1 ? open.length : ended);
    // What goes on longest is opened first, to be closed last.
    const reach = (mark: Mark) => {
      const end = marks.slice(i).findIndex((later) => !has(later, mark));
      return end === -1 ? marks.length : end;
    };
    const begun = own.filter((mark) => !has(open, mark)).sort((a, b) => reach(b) - reach(a));
    const isStart = out === "" || out.endsWith("\n");
    for (const mark of begun) {
      out += opening(mark, way);
      open.push(mark);
    }
    if (isBreak(i)) {
      out += i === 0 || i === nodes.length - 1 || isBreak(i - 1) || isBreak(i + 1) ? "<br>" : lineBreak;
    } else if (addresses.has(node)) {
      out += way.isPlain ? node.text : `<${node.text}>`;
    } else {
      out += writePiece(node, way, isStart);
    }
  });
  close(0);
  // Alone, a break stands for an empty line.
  return nodes.every((_, i) => isBreak(i)) ? `${out}<br>` : out;
}

function opening(mark: Mark, way: Way): string {
  if (mark.type === "link") {
    return "[";
  }
  return way.isTagged ? `<${TAGS[mark.type][1]}>` : TAGS[mark.type][0];
}

function closing(mark: Mark, way: Way): string {
  if (mark.type !== "link") {
    return way.isTagged || mark.type === "underline" ? `</${TAGS[mark.type][1]}>` : TAGS[mark.type][0];
  }
  return `](${destination(mark.attrs)})`;
}

const inBrackets = (text: string) => text.replace(/[\\<>"]/gu, "\\$&").replace(/&(?=#?\w+;)/gu, "&amp;");

function destination(attrs: DocNode["attrs"]): string {
  const url = String(attrs?.href ?? attrs?.src ?? "");
  const title = attrs?.title ? ` "${inBrackets(String(attrs.title))}"` : "";
  return (NEEDS_BRACKETS.test(url) ? `<${inBrackets(url)}>` : url) + title;
}

function writePiece(node: DocNode, way: Way, isStart: boolean): string {
  if (node.type === "wikiLink") {
    return `[[${String(node.attrs?.target ?? "")}]]`;
  }
  if (node.type === "image") {
    return `![${escapeText(String(node.attrs?.alt ?? ""))}](${destination(node.attrs)})`;
  }
  const text = node.text ?? "";
  if (node.marks?.some(({ type }) => type === "code")) {
    const runs = (text.match(/`+/gu) ?? []).map((run) => run.length);
    let ticks = 1;
    while (runs.includes(ticks)) {
      ticks += 1;
    }
    const pad = NEEDS_PAD.test(text) ? " " : "";
    return "`".repeat(ticks) + pad + text + pad + "`".repeat(ticks);
  }
  const escaped = way.escape(text);
  return (isStart && !way.isPlain ? escapeStart(escaped) : escaped).replace(/\n/gu, "&#10;");
}

const has = (marks: Mark[] | undefined, mark: Mark) => marks?.some((other) => markKey(other) === markKey(mark)) === true;
const markKey = ({ type, attrs }: Mark) =>
  type === "link" ? `link ${String(attrs?.href)} ${String(attrs?.title ?? "")}` : type;

/** `inline` without the spaces at the end of its lines, which show nothing. */
function trimmed(inline: DocNode[]): DocNode[] {
  const kept: DocNode[] = [];
  for (const node of [...inline].reverse()) {
    const isEnd = kept.length === 0 || kept[0].type === "hardBreak";
    const isCode = node.marks?.some(({ type }) => type === "code");
    const text = isEnd && !isCode ? node.text?.trimEnd() : node.text;
    if (node.type !== "text") {
      kept.unshift(node);
    } else if (text) {
      kept.unshift({ ...node, text });
    }
  }
  return kept;
}

/** `inline` with neighboring pieces of text that look alike made one. */
function joined(inline: DocNode[]): DocNode[] {
  const pieces: DocNode[] = [];
  for (const node of inline) {
    const last = pieces.at(-1);
    const isMore = node.type === "text" && last?.type === "text" && marksKey(last.marks) === marksKey(node.marks);
    if (isMore) {
      pieces[pieces.length - 1] = { ...last, text: `${last.text}${node.text}` };
    } else {
      pieces.push(node);
    }
  }
  return pieces;
}

/**
 * Whether two lists of blocks look the same in the app. Colors are not
 * compared (ADR-0034), nor is which 노트 a link goes to. An address that is
 * text in `b` may be a link in `a`: read, it becomes one, as when typed.
 */
export function looksSame(a: DocNode[], b: DocNode[]): boolean {
  return a.length === b.length && a.every((node, i) => isSame(node, b[i]));
}

function isSame(a: DocNode, b: DocNode): boolean {
  if (shellOf(a) !== shellOf(b)) {
    return false;
  }
  if (a.type !== "paragraph" && a.type !== "heading") {
    return looksSame(joined(a.content ?? []), joined(b.content ?? []));
  }
  const [read, wanted] = [a, b].map(({ content = [] }) => joined(trimmed(content)));
  const linked = wanted.flatMap((node) => (isPlainText(node) ? linkAddresses(node) : node));
  return [wanted, linked].some((line) => line.map(shellOf).join() === read.map(shellOf).join());
}

const DEFAULTS: Record<string, unknown> = { start: 1, colspan: 1, rowspan: 1, language: "" };

/** What a node says by itself, without what is in it. */
function shellOf({ type, attrs = {}, marks, text }: DocNode): string {
  const said = Object.entries(attrs).filter(
    ([name, value]) => value !== null && value !== undefined && name !== "noteId" && value !== DEFAULTS[name],
  );
  return JSON.stringify([type, said.sort(([a], [b]) => (a < b ? -1 : 1)), type === "hardBreak" ? "" : marksKey(marks), text]);
}

const marksKey = (marks: Mark[] = []) => marks.map(markKey).sort(byCodeUnit).join();
const isPlainText = ({ type, marks }: DocNode) =>
  type === "text" && !marks?.some((mark) => mark.type === "link" || mark.type === "code");

/** What `blocks` hold that their Markdown does not show, so an agent writing it back would drop. */
export function notInMarkdown(blocks: DocNode[]): string[] {
  const found = new Set<string>();
  const walk = (node: DocNode) => {
    if (node.type === "attachment") {
      found.add("attachments");
    }
    if (node.type === "taskItem") {
      found.add("subtask checkboxes");
    }
    if (node.type === "table" && !fitsPipes(node)) {
      found.add("tables with merged cells or more than a line in a cell");
    }
    node.content?.forEach(walk);
  };
  blocks.forEach(walk);
  if (found.size === 0 && !looksSame(markdownToBlocks(blocksToMarkdown(blocks)), blocks)) {
    found.add("formatting Markdown has no way to write");
  }
  return [...found];
}
