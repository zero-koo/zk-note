/**
 * Every shortcut of the app (zk-note#84). What answers a key, the menus that
 * name it and the window that lists them all read it from here. Those that
 * come with the editor are listed too, and shortcuts.test.ts holds the list
 * against the keys the editor has.
 */

import { KIND_NAME } from "./editor/kinds.ts";
import { IS_APPLE } from "./keyboard.ts";
import { known } from "./known.ts";

export interface Shortcut {
  name: string;
  /** Each that does it, written as ProseMirror does: `Mod` is ⌘ or Ctrl. Menus name the first. */
  keys: readonly [string, ...string[]];
  /** Where they are others on a Mac, an iPhone or an iPad. */
  appleKeys?: readonly [string, ...string[]];
}

export const SHORTCUTS = {
  search: { name: "검색", keys: ["Mod-k"] },
  close: { name: "열린 창이나 메뉴 닫기", keys: ["Escape"] },

  chat: { name: "대화 열기, 닫기", keys: ["Mod-j"] },
  sendChat: { name: "보내기", keys: ["Enter", "Mod-Enter"] },
  chatLineBreak: { name: "줄 바꾸기", keys: ["Shift-Enter"] },

  saveCapture: { name: "저장하고 닫기", keys: ["Enter"] },
  captureLineBreak: { name: "줄 바꾸기", keys: ["Shift-Enter"] },
  captureTarget: { name: "넣을 곳 바꾸기", keys: ["Tab"] },

  // Ctrl+T and Ctrl+C belong to the browser elsewhere. Windows may keep Ctrl+Shift+0 for its keyboard languages.
  task: { name: KIND_NAME.task, keys: ["Mod-Shift-9"], appleKeys: ["Ctrl-t", "Mod-Shift-9"] },
  plainCheckbox: { name: KIND_NAME.plainCheckbox, keys: ["Mod-Shift-0"], appleKeys: ["Ctrl-c", "Mod-Shift-0"] },
  paragraph: { name: KIND_NAME.paragraph, keys: ["Mod-Alt-0"] },
  heading1: { name: KIND_NAME.heading1, keys: ["Mod-Alt-1"] },
  heading2: { name: KIND_NAME.heading2, keys: ["Mod-Alt-2"] },
  heading3: { name: KIND_NAME.heading3, keys: ["Mod-Alt-3"] },
  bulletList: { name: KIND_NAME.bulletList, keys: ["Mod-Shift-8"] },
  orderedList: { name: KIND_NAME.orderedList, keys: ["Mod-Shift-7"] },
  blockquote: { name: KIND_NAME.blockquote, keys: ["Mod-Shift-b"] },
  codeBlock: { name: KIND_NAME.codeBlock, keys: ["Mod-Alt-c"] },

  blockMenu: { name: "블록 메뉴", keys: ["Mod-/"] },
  moveUp: { name: "위로 옮기기", keys: ["Alt-Shift-ArrowUp"] },
  moveDown: { name: "아래로 옮기기", keys: ["Alt-Shift-ArrowDown"] },
  indent: { name: "목록 들여쓰기", keys: ["Tab"] },
  outdent: { name: "목록 내어쓰기", keys: ["Shift-Tab"] },
  lineBreak: { name: "블록 안에서 줄 바꾸기", keys: ["Shift-Enter"] },
  nextCell: { name: "표의 다음 칸", keys: ["Tab"] },
  previousCell: { name: "표의 이전 칸", keys: ["Shift-Tab"] },
  leaveCode: { name: "코드블록에서 나가기", keys: ["Mod-Enter"] },

  inProgress: { name: "진행 중으로, 다시 할 일로", keys: ["Mod-Shift-Enter"] },
  dueAsTyped: { name: "새 태스크에서 날짜로 읽은 말을 글자로 두기", keys: ["Backspace"] },
  pick: { name: "목록에서 고르기, 풀기", keys: ["x"] },
  pickUp: { name: "윗줄까지 고르기", keys: ["Shift-ArrowUp"] },
  pickDown: { name: "아랫줄까지 고르기", keys: ["Shift-ArrowDown"] },
  comment: { name: "댓글 달기", keys: ["Mod-Enter"], appleKeys: ["Mod-Enter", "Ctrl-Enter"] },

  bold: { name: "굵게", keys: ["Mod-b"] },
  italic: { name: "기울임", keys: ["Mod-i"] },
  underline: { name: "밑줄", keys: ["Mod-u"] },
  strike: { name: "취소선", keys: ["Mod-Shift-s"] },
  code: { name: "인라인 코드", keys: ["Mod-e"] },
  selectionMenu: { name: "고른 글의 메뉴로", keys: ["Mod-/", "Alt-F10"] },
  previewLink: { name: "커서 옆 링크 미리보기", keys: ["Alt-Enter"] },
  undo: { name: "되돌리기", keys: ["Mod-z"] },
  redo: { name: "다시 실행", keys: ["Mod-Shift-z", "Mod-y"] },
} as const satisfies Record<string, Shortcut>;

export type ShortcutId = keyof typeof SHORTCUTS;

/** What makes a block when typed at the start of a line. */
export const TYPED = {
  task: "[ ]",
  plainCheckbox: "( )",
  heading1: "#",
  heading2: "##",
  heading3: "###",
  bulletList: "-",
  orderedList: "1.",
  blockquote: ">",
  codeBlock: "```",
} as const satisfies Partial<Record<ShortcutId, string>>;

/** What opens a list to pick from when typed. */
export const OPENS = {
  slashMenu: { name: "빈 줄에서 블록 넣기", typed: "/" },
  linkPicker: { name: "노트 링크", typed: "[[" },
  emojiList: { name: "이모지", typed: ":" },
} as const;

interface ShortcutGroup {
  title: string;
  ids: readonly ShortcutId[];
  /** Only for who may chat, or where there is a 빠른 캡처. */
  needs?: "chat" | "capture";
}

/** The list of them all, in the order it is shown. */
export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  { title: "앱", ids: ["search", "close"] },
  {
    title: "블록의 종류",
    ids: [
      "task",
      "plainCheckbox",
      "paragraph",
      "heading1",
      "heading2",
      "heading3",
      "bulletList",
      "orderedList",
      "blockquote",
      "codeBlock",
    ],
  },
  {
    title: "블록",
    ids: ["blockMenu", "moveUp", "moveDown", "indent", "outdent", "lineBreak", "nextCell", "previousCell", "leaveCode"],
  },
  { title: "글", ids: ["bold", "italic", "underline", "strike", "code", "selectionMenu", "previewLink", "undo", "redo"] },
  { title: "태스크", ids: ["inProgress", "dueAsTyped", "comment", "pick", "pickUp", "pickDown"] },
  { title: "대화", ids: ["chat", "sendChat", "chatLineBreak"], needs: "chat" },
  { title: "빠른 캡처", ids: ["saveCapture", "captureLineBreak", "captureTarget"], needs: "capture" },
];

export function keysOf(id: ShortcutId, isApple = IS_APPLE): readonly [string, ...string[]] {
  const shortcut: Shortcut = SHORTCUTS[id];
  return (isApple && shortcut.appleKeys) || shortcut.keys;
}

const APPLE_NAMES: Record<string, string> = {
  Mod: "⌘",
  Ctrl: "⌃",
  Alt: "⌥",
  Shift: "⇧",
  Enter: "↵",
  ArrowUp: "↑",
  ArrowDown: "↓",
  Escape: "Esc",
  Backspace: "⌫",
};
const OTHER_NAMES: Record<string, string> = { Mod: "Ctrl", ArrowUp: "↑", ArrowDown: "↓", Escape: "Esc" };

/** Keys as they are shown: "⌘⇧9" or "Ctrl+Shift+9". */
export function keysLabel(keys: string, isApple = IS_APPLE): string {
  const names = isApple ? APPLE_NAMES : OTHER_NAMES;
  return keys
    .split("-")
    .map((key) => names[key] ?? (key.length === 1 ? key.toUpperCase() : key))
    .join(isApple ? "" : "+");
}

/** The one a menu names beside what it does. */
export const shortcutLabel = (id: ShortcutId): string => keysLabel(keysOf(id)[0]);

/** For `aria-keyshortcuts`. */
export const ariaShortcut = (id: ShortcutId): string =>
  keysOf(id)
    .map((keys) =>
      keys
        .split("-")
        .map(
          (key) =>
            ({ Mod: IS_APPLE ? "Meta" : "Control", Ctrl: "Control" })[key] ?? (key.length === 1 ? key.toUpperCase() : key),
        )
        .join("+"),
    )
    .join(" ");

/** For an editor extension's `addKeyboardShortcuts`. */
export const keymapFor = <Run>(id: ShortcutId, run: Run): Record<string, Run> =>
  Object.fromEntries(keysOf(id).map((keys) => [keys, run]));

const LETTER = /^[a-z]$/u;
const TYPED_LETTER = /^[a-zA-Z]$/u;
const DIGIT = /^\d$/u;
const OTHER_CHARACTER = /[^a-zA-Z0-9ㄱ-ㅣ]/u;

type Pressed = Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">;

/**
 * Whether a press is one of the shortcut's. With a 한글 keyboard on, T comes as
 * "ㅅ", and with Shift 9 comes as "(", so then it is told by which key it is.
 * Not when Ctrl and Alt wrote another character: on Windows they are AltGr,
 * which types "}" on a German keyboard's 0.
 */
export function isPressed(event: Pressed, id: ShortcutId, isApple = IS_APPLE): boolean {
  return keysOf(id, isApple).some((keys) => {
    const parts = keys.split("-");
    const key = known(parts.pop(), "the key of a shortcut");
    const has = (name: string) => parts.includes(name);
    return (
      event.metaKey === (isApple && has("Mod")) &&
      event.ctrlKey === (has("Ctrl") || (!isApple && has("Mod"))) &&
      event.altKey === has("Alt") &&
      event.shiftKey === has("Shift") &&
      !(has("Alt") && !isApple && isWritten(event.key)) &&
      isKey(event, key)
    );
  });
}

/** Whether it is a character neither the shortcuts nor a 한글 keyboard have. */
const isWritten = (key: string): boolean => key.length === 1 && OTHER_CHARACTER.test(key);

function isKey({ key, code }: Pressed, wanted: string): boolean {
  if (LETTER.test(wanted)) {
    return TYPED_LETTER.test(key) ? key.toLowerCase() === wanted : code === `Key${wanted.toUpperCase()}`;
  }
  if (DIGIT.test(wanted)) {
    return code === `Digit${wanted}` || key === wanted;
  }
  return key === wanted;
}
