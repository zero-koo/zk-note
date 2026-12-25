// convex/markdownRead.ts
//
// Markdown an agent writes, as the blocks the app's editor makes (ADR-0035).
// The parser is the one the app reads pasted Markdown with. What it says is
// put into the JSON the editor stores, attributes included, so a body made
// here is like one typed in the app.
//
// Pure functions only. `markdownWrite.ts` is the way back.

import MarkdownIt from "markdown-it";
import type { DocNode, HolderNode } from "./noteDoc.ts";

type Mark = NonNullable<DocNode["marks"]>[number];
type Token = ReturnType<MarkdownIt["parse"]>[number];

/** Tags read in a line, by the token they stand for. Any other is shown as typed. */
const TAGS: Record<string, string> = { strong: "strong", b: "strong", em: "em", i: "em", s: "s", del: "s", u: "u" };
/** Each letter in both cases, not the `i` flag: with `u` that takes `ſ` for an `s`. */
const TAG_NAMES = Object.keys(TAGS).map((tag) => tag.replace(/[a-z]/gu, (char) => `[${char}${char.toUpperCase()}]`));
const OPEN_TAG = new RegExp(`<(?<tag>${TAG_NAMES.join("|")})>`, "uy");
const MARKS: Record<string, string> = { strong: "bold", em: "italic", s: "strike", u: "underline" };
/** The order the editor stores marks in. */
const MARK_ORDER = ["link", "bold", "code", "italic", "strike", "underline"];

const CJK = /[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

const NO_LIST = "\uFDD0";

const LEADS_OUT = /^(?:https?:\/\/|mailto:|tel:)/u;
const HAS_SPACE = /\s/u;
const SPACES = /\s+/u;
const CHECKBOX = /^\[(?<tick>[ xX])\](?:\s+|$)/u;
const LAST_LINE_BREAK = /\n$/u;
const LINE_BREAK = /\r\n?|\n/u;
const ROW_START = /^[\s>]*\|?/u;
const CELL_BORDER = /(?<!\\)\|/u;
const TEXT_ALIGN = /text-align:(?<align>\w+)/u;
const OPEN_OR_CLOSE = /^(?<name>\w+)_(?<side>open|close)$/u;

const parser = makeParser();

function makeParser(): MarkdownIt {
  const md = new MarkdownIt({ breaks: true, linkify: true });
  // A link out of the app, as it was typed. The rest, such as a path in a repo, stays text: it leads nowhere from here.
  md.validateLink = (url) => LEADS_OUT.test(url.toLowerCase());
  md.normalizeLink = (url) => url;
  md.normalizeLinkText = (url) => url;
  // Only what has http(s):// is a link by itself: `README.md` and `a@b.c` are not.
  md.linkify.set({ fuzzyLink: false, fuzzyEmail: false, fuzzyIP: false });
  for (const schema of ["ftp:", "mailto:", "//"]) {
    md.linkify.add(schema, null as never);
  }
  // `[a]: b` would vanish from what is shown.
  // `글` right over `---` is a line and a divider here, not a heading.
  md.disable(["reference", "lheading"]);

  // `12. 24. 회의` is a date, where CommonMark has a list in a list. No
  // marker is read in it with a character no text has between number and dot.
  md.core.ruler.after("normalize", "dates", (state) => {
    state.src = state.src.replace(/^(?<day>(?:[ \t>]|[-*+][ \t])*\d+)(?=\.[ \t]+\d+\.(?:\s|$))/gmu, `$<day>${NO_LIST}`);
  });
  md.core.ruler.after("block", "dates_done", ({ tokens }) => {
    for (const token of tokens) {
      token.content = token.content.replaceAll(NO_LIST, "");
    }
  });

  // `**중요(필수)**는`: CommonMark closes no emphasis between punctuation and
  // a letter, which in Korean is where a particle goes.
  md.inline.State = class extends md.inline.State {
    override scanDelims(start: number, canSplitWord: boolean) {
      const found = super.scanDelims(start, canSplitWord);
      if (this.src[start] === "_") {
        return found;
      }
      const before = this.src[start - 1] ?? " ";
      const after = this.src[start + found.length] ?? " ";
      return {
        ...found,
        can_open: found.can_open || (CJK.test(before) && !HAS_SPACE.test(after)),
        can_close: found.can_close || (CJK.test(after) && !HAS_SPACE.test(before)),
      };
    }
  };

  md.inline.ruler.before("link", "wiki_link", (state, silent) => {
    const name = matchAt(/\[\[(?<title>[^[\]\n]+)\]\]/uy, state.src, state.pos, state.posMax);
    if (name === null) {
      return false;
    }
    if (!silent) {
      state.push("wiki_link", "", 0).content = name[1];
    }
    state.pos += name[0].length;
    return true;
  });

  md.inline.ruler.before("autolink", "tags", (state, silent) => {
    const lineBreak = matchAt(/<br\s*\/?>/iuy, state.src, state.pos, state.posMax);
    if (lineBreak !== null) {
      if (!silent) {
        state.push("hardbreak", "br", 0);
      }
      state.pos += lineBreak[0].length;
      return true;
    }
    const open = matchAt(OPEN_TAG, state.src, state.pos, state.posMax);
    if (open === null) {
      return false;
    }
    const close = `</${open[1]}>`;
    const start = state.pos + open[0].length;
    const end = state.src.indexOf(close, start);
    if (end === -1 || end + close.length > state.posMax) {
      return false;
    }
    if (!silent) {
      const { posMax } = state;
      const type = TAGS[open[1].toLowerCase()];
      state.push(`${type}_open`, "", 1);
      state.pos = start;
      state.posMax = end;
      state.md.inline.tokenize(state);
      state.push(`${type}_close`, "", -1);
      state.posMax = posMax;
    }
    state.pos = end + close.length;
    return true;
  });

  // Before the text is read, where `\[ ]` is still told from `[ ]`.
  md.core.ruler.after("dates_done", "plain_checkbox", ({ tokens }) => {
    tokens.forEach((token, i) => {
      if (token.type !== "inline" || tokens[i - 1]?.type !== "paragraph_open" || tokens[i - 2]?.type !== "list_item_open") {
        return;
      }
      const box = CHECKBOX.exec(token.content);
      if (box === null) {
        return;
      }
      tokens[i - 2].meta = { checked: box[1] !== " " };
      token.content = token.content.slice(box[0].length);
    });
  });
  return md;
}

function matchAt(pattern: RegExp, src: string, at: number, end: number): RegExpExecArray | null {
  pattern.lastIndex = at;
  const match = pattern.exec(src);
  return match !== null && at + match[0].length <= end ? match : null;
}

/** Markdown as blocks: none for nothing. `- [ ]` is a plain checkbox and makes no 태스크 (ADR-0032). */
export function markdownToBlocks(markdown: string): DocNode[] {
  const root: HolderNode = { type: "doc", content: [] };
  const open = [root];
  const innermost = (): HolderNode => {
    const node = open.at(-1);
    if (node === undefined) {
      throw new Error("Markdown closes a block it did not open");
    }
    return node;
  };
  const put = (node: DocNode) => innermost().content.push(node);
  const enter = (node: HolderNode) => {
    put(node);
    open.push(node);
  };
  for (const token of parser.parse(markdown, {})) {
    const { type } = token;
    if (type === "inline") {
      const content = inlineNodes(token);
      if (content.length > 0) {
        innermost().content = content;
      }
    } else if (type === "fence" || type === "code_block") {
      const text = token.content.replace(LAST_LINE_BREAK, "");
      const language = token.info.trim().split(SPACES)[0] || null;
      put({ type: "codeBlock", attrs: { language }, ...(text === "" ? {} : { content: [{ type: "text", text }] }) });
    } else if (type === "hr") {
      put({ type: "horizontalRule" });
    } else if (type in OPENERS) {
      enter({ ...OPENERS[type](token), content: [] });
    } else if (type in CLOSERS) {
      closed(innermost());
      open.pop();
    }
  }
  return root.content;
}

/** Why a table in `markdown` cannot be read whole, or `null`: cells past its header's would vanish. */
export function overflowProblem(markdown: string): string | null {
  const lines = markdown.split(LINE_BREAK);
  let columns = 0;
  for (const { type, map } of parser.parse(markdown, {})) {
    if (type === "table_open") {
      columns = 0;
    } else if (type === "th_open") {
      columns += 1;
    } else if (type === "tr_open" && columns > 0) {
      if (map === null) {
        throw new Error("A table's row has no line");
      }
      const cells = lines[map[0]].replace(ROW_START, "").split(CELL_BORDER);
      if (cells.slice(columns).some((cell) => cell.trim() !== "")) {
        return "A table has a row with more cells than its header. Nothing was changed. Write \\| for a bar inside a cell, in `code` too.";
      }
    }
  }
  return null;
}

const OPENERS: Record<string, (token: Token) => Omit<DocNode, "content">> = {
  paragraph_open: () => ({ type: "paragraph" }),
  heading_open: ({ tag }) => ({ type: "heading", attrs: { level: Number(tag.slice(1)) } }),
  blockquote_open: () => ({ type: "blockquote" }),
  bullet_list_open: () => ({ type: "bulletList" }),
  ordered_list_open: (token) => ({ type: "orderedList", attrs: { start: Number(token.attrGet("start") ?? 1), type: null } }),
  list_item_open: ({ meta }) => ({ type: "listItem", attrs: { checked: meta?.checked ?? null } }),
  table_open: () => ({ type: "table" }),
  tr_open: () => ({ type: "tableRow" }),
  th_open: (token) => ({ type: "tableHeader", attrs: cellAttrs(alignOf(token)) }),
  td_open: (token) => ({ type: "tableCell", attrs: cellAttrs(alignOf(token)) }),
};
const CLOSERS = Object.fromEntries(Object.keys(OPENERS).map((type) => [type.replace("_open", "_close"), true]));

/** A cell's attributes as the app stores them. */
export const cellAttrs = (align: string | null) => ({ colspan: 1, rowspan: 1, colwidth: null, align });
const alignOf = (token: Token) => TEXT_ALIGN.exec(token.attrGet("style") ?? "")?.[1] ?? null;

/** Gives a block just read what the editor's schema wants of it. */
function closed(node: DocNode): void {
  const { content = [] } = node;
  if (node.type === "tableHeader" || node.type === "tableCell") {
    node.content = [withInline({ type: "paragraph" }, content)];
  } else if (node.type === "listItem" && content[0]?.type !== "paragraph") {
    content.unshift({ type: "paragraph" });
  } else if (node.type === "blockquote" && content.length === 0) {
    content.push({ type: "paragraph" });
  } else if (content.length === 0) {
    Reflect.deleteProperty(node, "content");
  }
}

/** `block` holding `inline` and nothing else. */
export function withInline(block: DocNode, inline: DocNode[]): DocNode {
  const { content: _old, ...rest } = block;
  return inline.length > 0 ? { ...rest, content: inline } : rest;
}

/** Markdown as what one block holds. `- `, `# ` and the like at its start are text. */
export function markdownToInline(markdown: string): DocNode[] {
  return parser.parseInline(markdown.replace(/\r\n?/gu, "\n"), {}).flatMap(inlineNodes);
}

function inlineNodes({ children }: Token): DocNode[] {
  const nodes: DocNode[] = [];
  const active = new Map<string, Mark>();
  const marks = (): Pick<DocNode, "marks"> => {
    const list = MARK_ORDER.flatMap((type) => active.get(type) ?? []);
    return list.length > 0 ? { marks: list } : {};
  };
  const putText = (text: string, styled: Pick<DocNode, "marks">) => {
    if (text === "") {
      return;
    }
    const last = nodes.at(-1);
    if (last?.type === "text" && JSON.stringify(last.marks) === JSON.stringify(styled.marks)) {
      last.text += text;
    } else {
      nodes.push({ type: "text", ...styled, text });
    }
  };
  for (const token of children ?? []) {
    const { type, content } = token;
    if (type === "text") {
      putText(content, marks());
    }
    // The editor puts no other mark on code. A link says more than its code look does.
    else if (type === "code_inline") {
      putText(content, active.has("link") ? marks() : { marks: [{ type: "code" }] });
    } else if (type === "softbreak" || type === "hardbreak") {
      nodes.push({ type: "hardBreak" });
    } else if (type === "wiki_link") {
      nodes.push({ type: "wikiLink", attrs: { target: content, noteId: null }, ...marks() });
    } else if (type === "image") {
      const alt = (token.children ?? []).map((child) => child.content).join("");
      const attrs = { src: token.attrGet("src"), alt: alt || null, title: token.attrGet("title"), width: null, height: null };
      nodes.push({ type: "image", attrs, ...marks() });
    } else if (type === "link_open") {
      active.set("link", linkMark(token.attrGet("href") ?? "", token.attrGet("title")));
    } else if (type === "link_close") {
      active.delete("link");
    } else {
      const [, name, side] = OPEN_OR_CLOSE.exec(type) ?? [];
      const mark = MARKS[name];
      if (mark === undefined) {
        continue;
      }
      if (side === "open") {
        active.set(mark, { type: mark });
      } else {
        active.delete(mark);
      }
    }
  }
  // `<br>` alone is a line with nothing in it: Markdown has no other way to say one.
  return nodes.every(({ type }) => type === "hardBreak") ? nodes.slice(1) : nodes;
}

const linkMark = (href: string, title: string | null): Mark => ({
  type: "link",
  attrs: { href, target: "_blank", rel: "noopener noreferrer nofollow", class: null, title },
});

/** `node`, a piece of text, cut into its addresses, each made a link as reading them makes one, and what is between. */
export function linkAddresses(node: DocNode): DocNode[] {
  const text = node.text ?? "";
  const pieces: DocNode[] = [];
  let at = 0;
  for (const { index, lastIndex, url } of parser.linkify.match(text) ?? []) {
    if (index > at) {
      pieces.push({ ...node, text: text.slice(at, index) });
    }
    pieces.push({ ...node, text: text.slice(index, lastIndex), marks: [linkMark(url, null), ...(node.marks ?? [])] });
    at = lastIndex;
  }
  return at < text.length ? [...pieces, { ...node, text: text.slice(at) }] : pieces;
}
