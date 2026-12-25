/**
 * A shortcut for every app, which the 사용자 presses to choose (ADR-0045). It
 * is kept as "Ctrl-Alt-KeyN", by the place of the key and not by what it
 * writes: src-tauri/src/capture/hotkey.rs reads it, and knows which keys can
 * be one.
 */

import { known } from "./known.ts";
import { keysLabel, keysOf, SHORTCUTS, type ShortcutId } from "./shortcuts.ts";

/** In the order a Mac shows them. */
const HELD = [
  ["Ctrl", "ctrlKey"],
  ["Alt", "altKey"],
  ["Shift", "shiftKey"],
  ["Meta", "metaKey"],
] as const;

type Pressed = Pick<KeyboardEvent, "code" | (typeof HELD)[number][1]>;

const HELD_KEY = /^(?:Control|Alt|Shift|Meta|Fn|CapsLock)/u;
const LETTER = /^[a-z]$/u;
const DIGIT = /^\d$/u;
/** What the place of a letter or a digit has before it. */
const PLACE_KIND = /^(?:Key|Digit)/u;
const PLAIN_COMMAND = /^(?:Shift-)?Meta-/u;

/** The keys held, or null while there is no key among them but ⌃, ⌥, ⇧ and ⌘. */
export function pressedKeys(event: Pressed): string | null {
  if (HELD_KEY.test(event.code) || event.code === "") {
    return null;
  }
  return [...HELD.flatMap(([name, held]) => (event[held] ? [name] : [])), event.code].join("-");
}

const MARKS: Record<string, string> = {
  Equal: "=",
  Minus: "-",
  BracketLeft: "[",
  BracketRight: "]",
  Quote: "'",
  Semicolon: ";",
  Backslash: "\\",
  Comma: ",",
  Slash: "/",
  Period: ".",
  Backquote: "`",
};

const markOf = (code: string) => MARKS[code] ?? code.replace(PLACE_KIND, "");

export function globalKeysLabel(keys: string): string {
  const parts = keys.split("-");
  const code = known(parts.pop(), "the key of a shortcut");
  const held = parts.map((name) => keysLabel(name === "Meta" ? "Mod" : name, true));
  return [...held, markOf(code)].join("");
}

/** ⌘ and a key, which nearly every app has a use for: taken here, ⌘C would copy nowhere. */
export const isPlainCommand = (keys: string): boolean => PLAIN_COMMAND.test(keys);

/** Where `key` is, of a shortcut kept by what it writes. */
function placeOf(key: string): string {
  if (LETTER.test(key)) {
    return `Key${key.toUpperCase()}`;
  }
  return DIGIT.test(key) ? `Digit${key}` : key;
}

/** What the same keys do inside this app. */
export function doneInApp(keys: string): string | null {
  const label = globalKeysLabel(keys);
  const inOrder = (own: string) => {
    const parts = own.replace("Mod", "Meta").split("-");
    const key = known(parts.pop(), "the key of a shortcut");
    return globalKeysLabel([...HELD.flatMap(([name]) => (parts.includes(name) ? [name] : [])), placeOf(key)].join("-"));
  };
  const same = (Object.keys(SHORTCUTS) as ShortcutId[]).find((id) => keysOf(id, true).some((own) => inOrder(own) === label));
  return same ? SHORTCUTS[same].name : null;
}
