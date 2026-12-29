/**
 * The slash menu (issue #50): `/` typed on an empty line opens a list of
 * blocks to insert there. So does the + beside a block (zk-note#208), which
 * types nothing: the text holds no `/` to be left behind or saved, and the
 * first letter typed closes the menu and stays as text. This module owns what the list holds, how typing
 * after the `/` narrows it, and the edits that put a block in; the editor
 * screen draws the list and asks for whatever needs the backend (a 태스크
 * to reference, today's 데일리 노트).
 */

import { type Editor, Extension, type Range } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { ResolvedPos } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey, TextSelection, type Transaction } from "@tiptap/pm/state";
import { exitSuggestion, Suggestion } from "@tiptap/suggestion";
import { initials, keystrokes, normalize } from "../hangul.ts";
import { OPENS, type ShortcutId, TYPED } from "../shortcuts.ts";
import { convertRows, joinLists, putCursor, rowOfLine, sharedKind } from "./blocks.ts";
import { type BlockKind, KIND_NAME } from "./kinds.ts";

/** The kinds that stand at the end of SLASH_ITEMS. 체크박스 has a place of its own there. */
const LINE_KINDS = [
  "heading1",
  "heading2",
  "heading3",
  "bulletList",
  "orderedList",
  "blockquote",
] as const satisfies readonly BlockKind[];
type LineKind = (typeof LINE_KINDS)[number];
/** The kinds the line is turned into as the block menu does (`convertRows`). */
const TURNED_KINDS = ["plainCheckbox", ...LINE_KINDS] as const;
type TurnedKind = (typeof TURNED_KINDS)[number];

export type SlashBlock =
  | "task"
  | "plainCheckbox"
  | "dailyLink"
  | "noteLink"
  | "newNote"
  | "codeBlock"
  | "table"
  | "attachment"
  | "emoji"
  | "divider"
  | LineKind;

/** Those that hold text alone, and can go in anything that is written. */
export const TEXT_BLOCKS: readonly SlashBlock[] = [...LINE_KINDS, "codeBlock", "table", "divider"];

export interface SlashItem {
  block: SlashBlock;
  name: string;
  /** What typing the block by hand looks like, when it can be typed. */
  hint: string | null;
  /** What makes the block with no menu. */
  shortcut?: ShortcutId;
  /** Other words the item is found by. */
  aliases: readonly string[];
}

const LINE_KIND_ALIASES: Record<LineKind, readonly string[]> = {
  heading1: ["h1", "heading 1"],
  heading2: ["h2", "heading 2"],
  heading3: ["h3", "heading 3"],
  bulletList: ["글머리 기호 목록", "불릿", "리스트", "bullet", "list", "ul"],
  orderedList: ["번호 매기기 목록", "숫자", "리스트", "number", "ordered", "list", "ol"],
  blockquote: ["quote", "blockquote"],
};

/**
 * In the order a search finds them. A new one goes at the end, so that Enter
 * still takes what it took. LISTED has the order they are shown in.
 */
export const SLASH_ITEMS: readonly SlashItem[] = [
  { block: "task", name: KIND_NAME.task, hint: TYPED.task, shortcut: "task", aliases: ["할 일", "todo", "task"] },
  {
    block: "plainCheckbox",
    name: KIND_NAME.plainCheckbox,
    hint: TYPED.plainCheckbox,
    shortcut: "plainCheckbox",
    aliases: ["체크리스트", "준비물", "checklist", "checkbox"],
  },
  { block: "dailyLink", name: "데일리 노트 링크", hint: null, aliases: ["오늘", "daily", "today"] },
  {
    block: "noteLink",
    name: OPENS.linkPicker.name,
    hint: OPENS.linkPicker.typed,
    aliases: ["링크", "위키", "link", "note", "wiki"],
  },
  { block: "newNote", name: "새 노트", hint: null, aliases: ["페이지", "하위", "page", "new"] },
  {
    block: "codeBlock",
    name: KIND_NAME.codeBlock,
    hint: TYPED.codeBlock,
    shortcut: "codeBlock",
    aliases: ["code", "codeblock"],
  },
  { block: "table", name: "표", hint: null, aliases: ["테이블", "table"] },
  { block: "attachment", name: "이미지·파일", hint: null, aliases: ["파일", "첨부", "사진", "image", "file", "attachment"] },
  {
    block: "emoji",
    name: OPENS.emojiList.name,
    hint: OPENS.emojiList.typed,
    aliases: ["이모티콘", "스마일", "emoji", "smile"],
  },
  ...LINE_KINDS.map((kind) => ({
    block: kind,
    name: KIND_NAME[kind],
    hint: TYPED[kind],
    shortcut: kind,
    aliases: LINE_KIND_ALIASES[kind],
  })),
  { block: "divider", name: "구분선", hint: "---", aliases: ["가로줄", "divider", "line", "hr"] },
];

/** Listed first before anything is searched for, in DESIGN.md's order. 수식 waits for its block. */
const BASIC_BLOCKS: readonly SlashBlock[] = ["task", "plainCheckbox", ...TEXT_BLOCKS];
const isBasic = ({ block }: SlashItem) => BASIC_BLOCKS.includes(block);
const LISTED: readonly SlashItem[] = [
  ...BASIC_BLOCKS.flatMap((block) => SLASH_ITEMS.filter((item) => item.block === block)),
  ...SLASH_ITEMS.filter((item) => !isBasic(item)),
];

/** The open menu's items under their headings, in one list once searched. */
export function slashSections({ items, range }: SlashSession): { name: string; items: SlashItem[] }[] {
  if (range.to - range.from > "/".length) {
    return [{ name: "블록 삽입", items }];
  }
  return [
    { name: "기본 블록", items: items.filter(isBasic) },
    { name: "삽입", items: items.filter((item) => !isBasic(item)) },
  ];
}

/**
 * The items `query` (what follows the `/`) finds: by part of a name or an
 * alias, also while its last syllable is still being composed, or by the
 * initial consonants a name starts with ("ㅌㅅ" for 태스크). A space ends the
 * search, but for one a name has there: "제목 " may go on to be 제목 1.
 */
export function matchSlashItems(query: string): SlashItem[] {
  if (query === "") {
    return [...LISTED];
  }
  if (query.startsWith(" ")) {
    return [];
  }
  const q = normalize(query);
  const endsInSpace = query.endsWith(" ");
  const typed = keystrokes(q);
  return SLASH_ITEMS.filter((item) =>
    [item.name, ...item.aliases].some((word) => {
      if (endsInSpace && !word.toLowerCase().includes(query.toLowerCase())) {
        return false;
      }
      const w = normalize(word);
      return keystrokes(w).includes(typed) || initials(w).startsWith(q);
    }),
  );
}

export const SLASH_MENU_KEY = new PluginKey("slashMenu");

/**
 * Whether the menu may open for `/…` at `range`: only when that is all the
 * line holds, and not on a checkbox's line (the line is the 태스크's title)
 * or in code.
 */
export function slashAllowed(state: EditorState, range: Range): boolean {
  const $from = state.doc.resolve(range.from);
  const line = $from.parent;
  if (line.type.spec.code) {
    return false;
  }
  if (range.from !== $from.start() || range.to !== $from.end()) {
    return false;
  }
  return !isTaskTitle($from);
}

/** Whether `block` can go on the line the cursor is on, and would change it. */
export function canPut({ doc, schema, selection }: EditorState, block: SlashBlock): boolean {
  const { $from: $pos } = selection;
  if (block === "divider") {
    const index = $pos.index(-1);
    return $pos.node(-1).canReplaceWith(index, index + 1, schema.nodes.horizontalRule);
  }
  if (block === "table") {
    return !isIn($pos, "table");
  }
  if (!isTurnedInto(block)) {
    return true;
  }
  if (block === "blockquote" && isIn($pos, "blockquote")) {
    return false;
  }
  return sharedKind(doc, [rowOfLine($pos)]) !== block;
}

const isTurnedInto = (block: SlashBlock): block is TurnedKind => TURNED_KINDS.some((kind) => kind === block);

function isIn($pos: ResolvedPos, name: "blockquote" | "table"): boolean {
  for (let { depth } = $pos; depth > 0; depth--) {
    if ($pos.node(depth).type.name === name) {
      return true;
    }
  }
  return false;
}

/** Whether `$pos` is in a checkbox's own line, which is the 태스크's title. */
export function isTaskTitle($pos: ResolvedPos): boolean {
  return $pos.depth > 0 && $pos.node(-1).type.name === "taskItem" && $pos.index(-1) === 0;
}

/** The open menu. `range` is what was typed for it, which what is chosen replaces. Empty when nothing was. */
export interface SlashSession {
  editor: Editor;
  items: SlashItem[];
  range: Range;
}

interface SlashList {
  onStart: (session: SlashSession) => void;
  onUpdate: (session: SlashSession) => void;
  onExit: () => void;
  onKeyDown: (press: { event: KeyboardEvent }) => boolean;
}

/** Where the menu stands that was opened with no `/` typed, or null. */
const OPENED_KEY = new PluginKey<number | null>("openedSlashMenu");

const openedAt = (state: EditorState): number | null => OPENED_KEY.getState(state) ?? null;

/** Opens the menu on the empty line the cursor is on. */
export const openSlashMenu = ({ view }: Editor): void =>
  view.dispatch(view.state.tr.setMeta(OPENED_KEY, view.state.selection.from).scrollIntoView());

export function closeSlashMenu({ view }: Editor): void {
  if (openedAt(view.state) !== null) {
    view.dispatch(view.state.tr.setMeta(OPENED_KEY, null));
  }
  if (SLASH_MENU_KEY.getState(view.state)?.active) {
    exitSuggestion(view, SLASH_MENU_KEY);
  }
}

/**
 * Closes the menu, with the "/" that opened it taken out. What is typed after
 * that may be text, such as a path, and all of it stays, whether the menu
 * finds anything by it or not. Says whether a menu was open with nothing
 * typed to search it.
 */
export function leaveSlashMenu(editor: Editor): boolean {
  const typed = SLASH_MENU_KEY.getState(editor.state) as { active: boolean; range: Range } | undefined;
  const isSlashAlone = typed?.active === true && typed.range.to - typed.range.from === "/".length;
  const isBare = isSlashAlone || openedAt(editor.state) !== null;
  if (isSlashAlone) {
    editor.commands.deleteRange(typed.range);
  }
  closeSlashMenu(editor);
  return isBare;
}

/** Keeps the menu open for as long as the cursor stays on the line and the line stays empty. */
function openedMenu(editor: Editor, itemsAt: (state: EditorState) => SlashItem[], list: SlashList): Plugin<number | null> {
  return new Plugin<number | null>({
    key: OPENED_KEY,
    state: {
      init: () => null,
      apply(tr, before, _, state) {
        const asked: number | null | undefined = tr.getMeta(OPENED_KEY);
        const moved = before === null ? null : tr.mapping.mapResult(before);
        const carried = moved && !moved.deleted ? moved.pos : null;
        const at = asked === undefined ? carried : asked;
        const { empty, from } = state.selection;
        return at !== null && empty && from === at && slashAllowed(state, { from: at, to: at }) ? at : null;
      },
    },
    props: {
      handleKeyDown(view, event) {
        if (openedAt(view.state) === null) {
          return false;
        }
        if (event.key === "Escape") {
          closeSlashMenu(editor);
          return true;
        }
        return list.onKeyDown({ event });
      },
    },
    view: () => ({
      update(view, prevState) {
        const [before, at] = [prevState, view.state].map(openedAt);
        if (at === before) {
          return;
        }
        if (at === null) {
          list.onExit();
          return;
        }
        const session = { editor, items: itemsAt(view.state), range: { from: at, to: at } };
        if (before === null) {
          list.onStart(session);
        } else {
          list.onUpdate(session);
        }
      },
    }),
  });
}

export interface SlashMenuOptions {
  /** The list's rendering, set by the editor screen. Tiptap options need a default. */
  render: (() => SlashList) | null;
  /** The only blocks it offers. All of them when absent. */
  blocks: readonly SlashBlock[] | null;
}

export const SlashMenuExtension = Extension.create<SlashMenuOptions>({
  name: "slashMenu",

  addOptions() {
    return { render: null, blocks: null };
  },

  addProseMirrorPlugins() {
    const { render, blocks } = this.options;
    if (!render) {
      return [];
    }
    const offered = (state: EditorState, query: string) =>
      matchSlashItems(query).filter(({ block }) => (blocks?.includes(block) ?? true) && canPut(state, block));
    return [
      // Before the other, so that a "/" typed over it closes this one first.
      openedMenu(this.editor, (state) => offered(state, ""), render()),
      Suggestion<SlashItem>({
        editor: this.editor,
        pluginKey: SLASH_MENU_KEY,
        char: "/",
        startOfLine: true,
        // As the names are written: "/제목 1".
        allowSpaces: true,
        allow: ({ state, range }) => {
          const query = state.doc.textBetween(range.from, range.to).slice(1);
          // A sentence that begins with "/" is text.
          return slashAllowed(state, range) && !(query.includes(" ") && offered(state, query).length === 0);
        },
        items: ({ editor, query }) => offered(editor.view.state, query),
        render,
      }),
    ];
  },
});

/** Replace the typed `/…` with a block that needs nothing from the backend. */
export function insertSimpleBlock(
  editor: Editor,
  range: Range,
  block: Exclude<SlashBlock, "task" | "dailyLink" | "newNote" | "attachment" | "emoji">,
): void {
  const chain = editor.chain().focus().deleteRange(range);
  if (block === "divider" || isTurnedInto(block)) {
    chain
      .command(({ tr }) => {
        closeHistory(tr);
        return block === "divider" ? putDivider(tr) : turnLineInto(tr, block);
      })
      .run();
    // What is typed next is undone on its own.
    editor.view.dispatch(closeHistory(editor.state.tr));
    return;
  }
  switch (block) {
    case "codeBlock":
      chain.setCodeBlock().run();
      return;
    case "table":
      chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
      return;
    case "noteLink":
      // The `[[` picker takes over from here.
      chain.insertContent("[[").run();
      return;
  }
}

function turnLineInto(tr: Transaction, kind: TurnedKind): boolean {
  putCursor(tr, convertRows(tr, [rowOfLine(tr.selection.$from)], kind).from);
  return true;
}

/** Puts a rule in place of the empty line, with the cursor on an empty line after it. */
function putDivider(tr: Transaction): boolean {
  const { $from } = tr.selection;
  const { horizontalRule, paragraph } = tr.doc.type.schema.nodes;
  const rule = horizontalRule.create();
  const start = $from.before();
  const next = $from.node(-1).maybeChild($from.indexAfter(-1));
  const hasLine = next?.type === paragraph && next.content.size === 0;
  tr.replaceWith(start, $from.after(), hasLine ? rule : [rule, paragraph.create()]);
  tr.setSelection(TextSelection.create(tr.doc, start + rule.nodeSize + 1));
  return true;
}

/**
 * Turn the empty line the cursor is on into a checkbox. With `taskId` it is a
 * copy of that 태스크, holding only the id the way a stored 노트 does
 * (ADR-0014) until the 태스크 is looked up and shown; with `title` it is a
 * new checkbox, which becomes a 태스크 once it has a title (ADR-0012). Where a
 * checkbox list cannot stand in place of the line, it goes right after it.
 * The cursor ends at the end of the checkbox's line.
 */
export function insertCheckbox(editor: Editor, task: { title: string } | { taskId: string }): void {
  const { state } = editor;
  const { schema } = state;
  const title = "title" in task ? task.title : "";
  const line = schema.nodes.paragraph.create(null, title ? schema.text(title) : null);
  const list = schema.nodes.taskList.create(null, [
    schema.nodes.taskItem.create({ taskId: "taskId" in task ? task.taskId : null }, line),
  ]);
  const $at = state.selection.$from;
  const holder = $at.node(-1);
  const index = $at.index(-1);
  const replace = $at.parent.content.size === 0 && holder.canReplaceWith(index, index + 1, list.type);
  const start = replace ? $at.before() : $at.after();
  const tr = replace ? state.tr.replaceWith(start, $at.after(), list) : state.tr.insert(start, list);
  // Into the list, the item and its line, then past the title.
  tr.setSelection(TextSelection.create(tr.doc, start + 3 + line.content.size));
  // Next to a checkbox list, it joins that list rather than starting another.
  joinLists(tr, [start + list.nodeSize, start]);
  editor.view.dispatch(tr.scrollIntoView());
  editor.view.focus();
}
