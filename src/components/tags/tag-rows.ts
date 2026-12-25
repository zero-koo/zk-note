/** What the lists of 태그 show, worked out from the 노트 that have them (ADR-0038). Pure functions only. */

import { keystrokes } from "~/lib/hangul.ts";
import { isTag, withAbove } from "../../../convex/tagText.ts";

export interface TagRow {
  tag: string;
  /** Its own part of the name, without those it is under. */
  name: string;
  /** How many it is under. */
  depth: number;
  /** How many 노트 have it or one under it. */
  notes: number;
}

const byName = new Intl.Collator("ko", { numeric: true }).compare;

/** Every 태그 and what it is under, by name, each before those under it. */
export function tagRows(notes: readonly { tags: readonly string[] }[]): TagRow[] {
  const counts = new Map<string, number>();
  for (const { tags } of notes) {
    for (const tag of withAbove(tags)) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...counts]
    .map(([tag, count]) => ({ tag, path: tag.split("/"), notes: count }))
    .sort((a, b) => comparePaths(a.path, b.path))
    .map(({ path, ...row }) => ({ ...row, name: row.tag.slice(row.tag.lastIndexOf("/") + 1), depth: path.length - 1 }));
}

function comparePaths(a: string[], b: string[]): number {
  const at = a.findIndex((part, i) => part !== b[i]);
  if (at === -1) {
    return a.length - b.length;
  }
  if (at >= b.length) {
    return 1;
  }
  // Names the collator takes for one still sort apart, or what is under each would mix.
  return byName(a[at], b[at]) || (a[at] < b[at] ? -1 : 1);
}

const typed = (text: string) => keystrokes(text.toLowerCase());

/** Whether `query` may be on the way to `tag`. */
export const isBeginningOf = (query: string, tag: string): boolean => typed(tag).startsWith(typed(query));

const SUGGESTIONS = 8;

/**
 * The 태그 to finish `query` with, those that start with it first. A syllable
 * still being composed finds what it is on the way to. What is typed already
 * whole is not among them.
 */
export function tagSuggestions(tags: readonly string[], query: string): string[] {
  const start = typed(query);
  const found = [...withAbove(tags)].filter((tag) => isTag(tag) && tag !== query && typed(tag).includes(start));
  const rank = (tag: string) => (isBeginningOf(query, tag) ? 0 : 1);
  return found.sort((a, b) => rank(a) - rank(b) || byName(a, b)).slice(0, SUGGESTIONS);
}
