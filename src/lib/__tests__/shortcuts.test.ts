/** The list of shortcuts (zk-note#84): which press is which, how they are shown, and that none is missing. */
import { describe, expect, it } from "vitest";
import { getExtensionField, type AnyExtension } from "@tiptap/core";
import { BlockMenu } from "../editor/block-menu";
import { openEditor } from "../editor/__tests__/editor";
import { noteExtensions } from "../editor/extensions";
import { TaskFold } from "../editor/task-fold";
import { TaskStatus } from "../editor/task-status";
import { isPressed, keysLabel, keysOf, SHORTCUT_GROUPS, SHORTCUTS, type ShortcutId } from "../shortcuts";

const press = (key: string, code: string, ...held: ("metaKey" | "ctrlKey" | "altKey" | "shiftKey")[]) => ({
  key,
  code,
  metaKey: held.includes("metaKey"),
  ctrlKey: held.includes("ctrlKey"),
  altKey: held.includes("altKey"),
  shiftKey: held.includes("shiftKey"),
});

describe("which press is which", () => {
  it.each<[string, ReturnType<typeof press>, ShortcutId]>([
    ["⌃T", press("t", "KeyT", "ctrlKey"), "task"],
    ["⌃T with a 한글 keyboard", press("ㅅ", "KeyT", "ctrlKey"), "task"],
    ["⌃T with caps lock", press("T", "KeyT", "ctrlKey"), "task"],
    ["⌃T while a syllable is composed", press("Process", "KeyT", "ctrlKey"), "task"],
    ["⌃T where T is elsewhere", press("t", "KeyK", "ctrlKey"), "task"],
    ["⌃C with a 한글 keyboard", press("ㅊ", "KeyC", "ctrlKey"), "plainCheckbox"],
    ["⌘⇧9", press("(", "Digit9", "metaKey", "shiftKey"), "task"],
    ["⌘⇧0", press(")", "Digit0", "metaKey", "shiftKey"), "plainCheckbox"],
    ["⌘K with a 한글 keyboard", press("ㅏ", "KeyK", "metaKey"), "search"],
  ])("on a Mac takes %s", (_, event, id) => {
    expect(isPressed(event, id, true)).toBe(true);
  });

  it("leaves a Mac the keys that edit text and copy", () => {
    const ids = Object.keys(SHORTCUTS) as ShortcutId[];
    const taken = (event: ReturnType<typeof press>) => ids.filter((id) => isPressed(event, id, true));
    for (const key of ["a", "e", "k", "j", "d", "h"]) {
      expect(taken(press(key, `Key${key.toUpperCase()}`, "ctrlKey"))).toEqual([]);
    }
    expect(taken(press("c", "KeyC", "metaKey"))).toEqual([]);
  });

  it("leaves Ctrl+T and Ctrl+C to the browser elsewhere", () => {
    expect(isPressed(press("t", "KeyT", "ctrlKey"), "task", false)).toBe(false);
    expect(isPressed(press("c", "KeyC", "ctrlKey"), "plainCheckbox", false)).toBe(false);
    expect(isPressed(press("(", "Digit9", "ctrlKey", "shiftKey"), "task", false)).toBe(true);
    expect(isPressed(press(")", "Digit0", "ctrlKey", "shiftKey"), "plainCheckbox", false)).toBe(true);
  });
});

it("leaves what AltGr writes on Windows", () => {
  expect(isPressed(press("}", "Digit0", "ctrlKey", "altKey"), "paragraph", false)).toBe(false);
  expect(isPressed(press("ć", "KeyC", "ctrlKey", "altKey"), "codeBlock", false)).toBe(false);
  expect(isPressed(press("0", "Digit0", "ctrlKey", "altKey"), "paragraph", false)).toBe(true);
  expect(isPressed(press("ㅊ", "KeyC", "ctrlKey", "altKey"), "codeBlock", false)).toBe(true);
  // On a Mac ⌥ writes one with every key.
  expect(isPressed(press("º", "Digit0", "metaKey", "altKey"), "paragraph", true)).toBe(true);
});

it("shows keys as each keyboard names them", () => {
  expect(keysOf("task", true).map((keys) => keysLabel(keys, true))).toEqual(["⌃T", "⌘⇧9"]);
  expect(keysOf("task", false).map((keys) => keysLabel(keys, false))).toEqual(["Ctrl+Shift+9"]);
  expect(keysLabel("Alt-Shift-ArrowUp", true)).toBe("⌥⇧↑");
  expect(keysLabel("Alt-Shift-ArrowUp", false)).toBe("Alt+Shift+↑");
});

it("lists each shortcut once", () => {
  expect(SHORTCUT_GROUPS.flatMap(({ ids }) => ids).sort()).toEqual(Object.keys(SHORTCUTS).sort());
});

describe("the editor's own", () => {
  const inOrder = (keys: string) => {
    const parts = keys.toLowerCase().split("-");
    return [...parts.slice(0, -1).sort(), parts.at(-1)].join("-");
  };
  /** What any field of text does with them, and what is no shortcut: a key that writes or moves. */
  const UNLISTED = new Set(
    [
      ...["Mod-a", "Ctrl-a", "Ctrl-e", "Ctrl-h", "Ctrl-d", "Alt-d", "Enter", "Backspace", "Delete"],
      ...["Mod-Backspace", "Shift-Backspace", "Alt-Backspace", "Ctrl-Alt-Backspace", "Mod-Delete", "Alt-Delete"],
      ...["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"],
      // The same undo and redo on a Russian keyboard.
      ...["Mod-я", "Shift-Mod-я"],
      // The editor makes headings the app has no other way to.
      ...["Mod-Alt-4", "Mod-Alt-5", "Mod-Alt-6"],
    ].map(inOrder),
  );
  const bound = () => {
    const editor = openEditor({ extensions: [...noteExtensions(), TaskFold, TaskStatus, BlockMenu] });
    return new Set(
      editor.extensionManager.extensions.flatMap((extension: AnyExtension) => {
        const { name, options, storage } = extension;
        const type = editor.schema.nodes[name] ?? editor.schema.marks[name];
        const add = getExtensionField<() => object>(extension, "addKeyboardShortcuts", {
          name,
          options,
          storage,
          editor,
          type,
        });
        return Object.keys(add?.() ?? {}).map(inOrder);
      }),
    );
  };

  it("are all listed", () => {
    const listed = new Set(Object.keys(SHORTCUTS).flatMap((id) => keysOf(id as ShortcutId).map(inOrder)));
    expect([...bound()].filter((keys) => !listed.has(keys) && !UNLISTED.has(keys))).toEqual([]);
  });

  it("are there when listed", () => {
    const keys = bound();
    const ofEditor = SHORTCUT_GROUPS.filter(({ needsChat }) => !needsChat).flatMap(({ ids }) => ids);
    const missing = ofEditor.filter((id) => !keysOf(id).every((one) => keys.has(inOrder(one))));
    // Heard elsewhere: AppShell.tsx, each popup, block-menu.ts, use-picked.ts and link-press.ts.
    expect(missing).toEqual(["search", "close", "plainCheckbox", "selectionMenu", "previewLink"]);
  });
});
