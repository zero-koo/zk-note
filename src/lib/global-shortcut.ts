/**
 * A shortcut for every app, which the 사용자 presses to choose (ADR-0045). It
 * is kept as "Ctrl-Alt-KeyN", by the place of the key and not by what it
 * writes: src-tauri/src/capture/hotkey.rs reads it, and knows which keys can
 * be one.
 */

import { keysLabel, keysOf, SHORTCUTS, type ShortcutId } from "./shortcuts.ts";

/** In the order a Mac shows them. */
const HELD = [
  ["Ctrl", "ctrlKey"],
  ["Alt", "altKey"],
  ["Shift", "shiftKey"],
  ["Meta", "metaKey"],
] as const;

type Pressed = Pick<KeyboardEvent, "code" | (typeof HELD)[number][1]>;

/** The keys held, or null while there is no key among them but ⌃, ⌥, ⇧ and ⌘. */
export function pressedKeys(event: Pressed): string | null {
  if (/^(Control|Alt|Shift|Meta|Fn|CapsLock)/u.test(event.code) || event.code === "") {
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

const markOf = (code: string) => MARKS[code] ?? code.replace(/^(Key|Digit)/u, "");

export function globalKeysLabel(keys: string): string {
  const parts = keys.split("-");
  const code = parts.pop()!;
  const held = parts.map((name) => keysLabel(name === "Meta" ? "Mod" : name, true));
  return [...held, markOf(code)].join("");
}

/** ⌘ and a key, which nearly every app has a use for: taken here, ⌘C would copy nowhere. */
export const isPlainCommand = (keys: string): boolean => /^(Shift-)?Meta-/u.test(keys);

/** What the same keys do inside this app. */
export function doneInApp(keys: string): string | null {
  const label = globalKeysLabel(keys);
  const inOrder = (own: string) => {
    const parts = own.replace("Mod", "Meta").split("-");
    const key = parts.pop()!;
    const code = /^[a-z]$/u.test(key) ? `Key${key.toUpperCase()}` : /^\d$/u.test(key) ? `Digit${key}` : key;
    return globalKeysLabel([...HELD.flatMap(([name]) => (parts.includes(name) ? [name] : [])), code].join("-"));
  };
  const same = (Object.keys(SHORTCUTS) as ShortcutId[]).find((id) => keysOf(id, true).some((own) => inOrder(own) === label));
  return same ? SHORTCUTS[same].name : null;
}
