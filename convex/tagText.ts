// convex/tagText.ts
//
// What a 태그 is in the text of a 노트 (ADR-0038): `#여행`, `#여행/제주`. The
// text itself is the 태그, so the editor that paints it, the backend that
// indexes it and a rename all read it here. No Convex functions.

import { v, type Infer } from "convex/values";
import type { DocNode } from "./noteDoc";

/** A longer run of characters after a `#` is no 태그. */
export const TAG_MAX_LENGTH = 100;

/** How many 태그 of one 노트 are indexed, the first ones in it. */
export const NOTE_TAG_LIMIT = 500;

/** Stands for what no 태그 can touch or be in: code, a link, a 노트 link, an image. */
export const NO_TAG = "\uFFFC";

/** What may stand in a 태그. A `/` parts it from the one it is under. */
const TAG_CHARS = "\\p{L}\\p{N}\\p{M}_\\-/";

/** No lookbehind: a WebKit from before 16.4 does not parse it, nor then this file. */
const TAG_START = "(^|[\\s([{\"'“‘「『（])#";
const RUNS = new RegExp(`${TAG_START}([${TAG_CHARS}]+)`, "gu");

const LAST_RUN = new RegExp(`${TAG_START}([${TAG_CHARS}]+)$`, "u");
const WHOLE = new RegExp(`^[${TAG_CHARS}]+$`, "u");

/** `#fff`, `#1a2b3c`, `#1a2b3c80`: a color, as people write one. */
const HEX_COLOR = /^(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** Whether `name`, what follows the `#`, is a whole 태그: with a letter in it, and no color. */
export const isTag = (name: string): boolean =>
  name.length <= TAG_MAX_LENGTH &&
  /\p{L}/u.test(name) &&
  !HEX_COLOR.test(name) &&
  WHOLE.test(name) &&
  !name.split("/").includes("");

/** A 태그 in a text: its name, and where it stands, the `#` included. */
export interface FoundTag {
  tag: string;
  from: number;
  to: number;
}

/** The 태그 in one block's text, in which `NO_TAG` stands for each character of code and links. */
export function tagsIn(text: string): FoundTag[] {
  if (!text.includes("#")) return [];
  return [...text.matchAll(RUNS)].flatMap((run) => {
    const [, before, written] = run;
    // `#여행/` and `#여행//제주` end where a name is missing.
    const segments = written.split("/");
    const missing = segments.indexOf("");
    const whole = (missing === -1 ? segments : segments.slice(0, missing)).join("/");
    const from = run.index + before.length;
    // The same name typed on a Mac's file system comes in other code points.
    const tag = whole.normalize("NFC");
    return isTag(tag) ? [{ tag, from, to: from + 1 + whole.length }] : [];
  });
}

/** What has been typed of a 태그 that `text` ends in, and where its `#` is. */
export function tagBeingTyped(text: string): { query: string; from: number } | null {
  const run = LAST_RUN.exec(text);
  return run && { query: run[2].normalize("NFC"), from: run.index + run[1].length };
}

/** Whether `text` goes on with a 태그 that a cursor before it is in. */
export const goesOnWithTag = (text: string): boolean => WHOLE.test(text.slice(0, 1));

/** Whether `tag` is `above` or under it. */
export const isWithin = (tag: string, above: string): boolean => tag === above || tag.startsWith(`${above}/`);

/** `tags` and every 태그 one of them is under, each once: `여행/제주` has `여행` above it. */
export const withAbove = (tags: readonly string[]): Set<string> =>
  new Set(
    tags.flatMap((tag) => {
      const parts = tag.split("/");
      return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
    }),
  );

/** Blocks whose text is not the 노트's: code, and a 태스크's checkbox, which shows its title. A plain checkbox is text. */
export const HOLDS_NO_TAGS: ReadonlySet<string> = new Set(["codeBlock", "taskItem"]);

/** Marks on text that is code or an address. */
export const MARKS_WITHOUT_TAGS: ReadonlySet<string> = new Set(["code", "link"]);

const isUntaggable = (node: DocNode) => node.marks?.some(({ type }) => MARKS_WITHOUT_TAGS.has(type)) === true;

/** A block's inline nodes as `tagsIn` reads them, one character for each that is no text. */
const lineText = (inline: DocNode[]): string =>
  inline
    .map((node) => {
      if (node.type === "hardBreak") return "\n";
      if (node.type !== "text") return NO_TAG;
      const text = node.text ?? "";
      return isUntaggable(node) ? NO_TAG.repeat(text.length) : text;
    })
    .join("");

const isLine = (node: DocNode) => node.content?.some(({ type }) => type === "text") === true;

/** The 태그 a body holds, without repeats, in document order. */
export function docTags(doc: DocNode): string[] {
  const tags = new Set<string>();
  const walk = (node: DocNode) => {
    if (HOLDS_NO_TAGS.has(node.type)) return;
    if (isLine(node)) for (const { tag } of tagsIn(lineText(node.content!))) tags.add(tag);
    else node.content?.forEach(walk);
  };
  walk(doc);
  return [...tags].slice(0, NOTE_TAG_LIMIT);
}

/** `from` and what is under it become `to` and what is under that. With no `to`, only their `#` goes. */
export const retagFields = { from: v.string(), to: v.union(v.string(), v.null()) };
const retagValidator = v.object(retagFields);
export type Retag = Infer<typeof retagValidator>;

/** What `tag` is after `retag`: null when it is no 태그 any more. */
export const retaggedName = (tag: string, { from, to }: Retag): string | null =>
  !isWithin(tag, from) ? tag : to === null ? null : to + tag.slice(from.length);

/** `doc` after `retag`, or `doc` itself when it holds no such 태그. */
export function retagged(doc: DocNode, retag: Retag): DocNode {
  const walk = (node: DocNode): DocNode => {
    if (HOLDS_NO_TAGS.has(node.type) || node.content === undefined) return node;
    const content = isLine(node) ? retaggedLine(node.content, retag) : node.content.map(walk);
    return content.every((child, i) => child === node.content![i]) && content.length === node.content.length
      ? node
      : { ...node, content };
  };
  return walk(doc);
}

function retaggedLine(inline: DocNode[], { from, to }: Retag): DocNode[] {
  const depth = from.split("/").length;
  const text = lineText(inline);
  const cuts = tagsIn(text).flatMap((found) => {
    if (!isWithin(found.tag, from)) return [];
    const written = text
      .slice(found.from + 1, found.to)
      .split("/")
      .slice(0, depth)
      .join("/");
    return [{ start: found.from, end: found.from + 1 + written.length }];
  });
  if (cuts.length === 0) return inline;

  let at = 0;
  return inline.flatMap((node) => {
    const start = at;
    at += node.type === "text" ? (node.text ?? "").length : 1;
    if (node.type !== "text") return [node];
    let next = "";
    let done = start;
    for (const cut of cuts) {
      if (cut.end <= start || cut.start >= at) continue;
      next += text.slice(done, Math.max(cut.start, done));
      // A 태그 in several pieces, one of them bold, is written anew in the first.
      if (to === null) next += text.slice(Math.max(cut.start + 1, start), Math.min(cut.end, at));
      else if (cut.start >= start) next += `#${to}`;
      done = Math.min(cut.end, at);
    }
    if (done === start) return [node];
    next += text.slice(done, at);
    // A document holds no empty text.
    return next === "" ? [] : [{ ...node, text: next }];
  });
}
