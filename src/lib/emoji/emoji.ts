/**
 * The emoji there are, found by their names and the words for them in 한국어
 * and English. An emoji is written as its character and nothing more, so what
 * holds one is plain text. The names are read when first looked in.
 */

import { initials, keystrokes } from "../hangul.ts";
import file from "./emoji.json?url";

/** As in emoji.json (README.md): kinds, each with `[character, name, "other name|…", "word|…"]`. */
export type EmojiFile = { name: string; emojis: [string, string, string, string][] }[];

export interface Emoji {
  char: string;
  name: string;
  /** What it is found by, as the keys that type it. */
  keys: {
    names: readonly string[];
    /** The words its names are made of. */
    nameParts: readonly string[];
    words: readonly string[];
  };
  /** Its names and words by their initial consonants. */
  initials: readonly string[];
}

export interface EmojiKind {
  name: string;
  emojis: readonly Emoji[];
}

const normalize = (text: string) => text.toLowerCase().replace(/[\s_]+/gu, "");

export const readEmojis = (kinds: EmojiFile): EmojiKind[] =>
  kinds.map(({ name: kind, emojis }) => ({
    name: kind,
    emojis: emojis.map(([char, name, otherNames, words]) => {
      const names = [name, ...otherNames.split("|")];
      const keysOf = (texts: string[]) => texts.map((text) => keystrokes(normalize(text)));
      return {
        char,
        name,
        keys: {
          names: keysOf(names),
          nameParts: keysOf(names.flatMap((each) => each.split(" "))),
          words: keysOf(words.split("|")),
        },
        initials: [...names, ...words.split("|")].map((text) => initials(normalize(text))),
      };
    }),
  }));

let reading: Promise<EmojiKind[]> | undefined;

/** Read once. One that fails is tried again the next time. */
export function loadEmojis(): Promise<EmojiKind[]> {
  reading ??= fetch(file)
    .then(async (answer) => {
      if (!answer.ok) {
        throw new Error(`${file}: ${answer.status}`);
      }
      return readEmojis((await answer.json()) as EmojiFile);
    })
    .catch((error: unknown) => {
      reading = undefined;
      throw error;
    });
  return reading;
}

/** How well `typed` finds `emoji`, 0 best, or null for not at all. */
function rank(
  { keys: { names, nameParts, words }, initials: byInitials }: Emoji,
  query: string,
  typed: string,
): number | null {
  const begins = (key: string) => key.startsWith(typed);
  const holds = (key: string) => key.includes(typed);
  if (names.includes(typed)) {
    return 0;
  }
  if (nameParts.includes(typed)) {
    return 1;
  }
  if (words.includes(typed)) {
    return 2;
  }
  if (names.some(begins)) {
    return 3;
  }
  if (words.some(begins)) {
    return 4;
  }
  if (names.some(holds) || words.some(holds)) {
    return 5;
  }
  return byInitials.some((word) => word.startsWith(query)) ? 6 : null;
}

/**
 * What `query` finds, also while its last syllable is still being composed,
 * best first. Of those as good, the ones in `recent` come first.
 */
export function findEmojis(kinds: readonly EmojiKind[], query: string, recent: readonly string[]): Emoji[] {
  const q = normalize(query);
  if (q === "") {
    return [];
  }
  const typed = keystrokes(q);
  const age = (emoji: Emoji) => (recent.includes(emoji.char) ? recent.indexOf(emoji.char) : recent.length);
  return kinds
    .flatMap(({ emojis }) => emojis)
    .flatMap((emoji) => {
      const at = rank(emoji, q, typed);
      return at === null ? [] : [{ emoji, at }];
    })
    .sort((a, b) => a.at - b.at || age(a.emoji) - age(b.emoji))
    .map(({ emoji }) => emoji);
}

const BEING_TYPED = /(?:^|\s):(?<query>(?:[\p{L}+-][\p{L}\p{N}_+-]*)?)$/u;
const LONE_CAPITAL = /^\p{Lu}$/u;

/**
 * The `:…` that `before`, the line up to the cursor, ends in, and where its
 * colon is. It stands at the start of the line or after a space, and goes on
 * with a letter, so `10:30`, `https:` and `:)` are none. A lone capital is a
 * face too: `:D`.
 */
export function emojiBeingTyped(before: string): { from: number; query: string } | null {
  const match = BEING_TYPED.exec(before);
  if (match === null || LONE_CAPITAL.test(match[1])) {
    return null;
  }
  return { from: before.length - match[1].length - 1, query: match[1] };
}
