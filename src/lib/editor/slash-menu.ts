/**
 * The slash menu (issue #50): `/` typed on an empty line opens a list of
 * blocks to insert there. This module owns what the list holds, how typing
 * after the `/` narrows it, and the edits that put a block in; the editor
 * screen draws the list and asks for whatever needs the backend (a 태스크
 * to reference, today's 데일리 노트).
 */

import { Extension, type Editor, type Range } from "@tiptap/core";
import type { ResolvedPos } from "@tiptap/pm/model";
import { PluginKey, TextSelection, type EditorState } from "@tiptap/pm/state";
import { KIND_NAME, joinLists } from "./blocks";
import { makePlainCheckbox } from "./plain-checkbox";
import { Suggestion, type SuggestionOptions } from "@tiptap/suggestion";

export type SlashBlock =
  "task" | "plainCheckbox" | "dailyLink" | "noteLink" | "newNote" | "codeBlock" | "table" | "attachment";

export interface SlashItem {
  block: SlashBlock;
  name: string;
  /** What typing the block by hand looks like, when it can be typed. */
  hint: string | null;
  /** Other words the item is found by. */
  aliases: readonly string[];
}

/** In the order DESIGN.md lists them. 수식 waits for its block. */
export const SLASH_ITEMS: readonly SlashItem[] = [
  { block: "task", name: KIND_NAME.task, hint: "[ ]", aliases: ["할 일", "todo", "task"] },
  {
    block: "plainCheckbox",
    name: KIND_NAME.plainCheckbox,
    hint: "( )",
    aliases: ["체크리스트", "준비물", "checklist", "checkbox"],
  },
  { block: "dailyLink", name: "데일리 노트 링크", hint: null, aliases: ["오늘", "daily", "today"] },
  { block: "noteLink", name: "노트 링크", hint: "[[", aliases: ["링크", "위키", "link", "note", "wiki"] },
  { block: "newNote", name: "새 노트", hint: null, aliases: ["페이지", "하위", "page", "new"] },
  { block: "codeBlock", name: KIND_NAME.codeBlock, hint: "```", aliases: ["code", "codeblock"] },
  { block: "table", name: "표", hint: null, aliases: ["테이블", "table"] },
  { block: "attachment", name: "이미지·파일", hint: null, aliases: ["파일", "첨부", "사진", "image", "file", "attachment"] },
];

const INITIALS = [..."ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"];
// Compound vowels and final clusters as the keys that type them, so a
// syllable still being composed ("탯" on the way to "태스") reads as the
// start of the word it becomes.
const MEDIALS = "ㅏ ㅐ ㅑ ㅒ ㅓ ㅔ ㅕ ㅖ ㅗ ㅗㅏ ㅗㅐ ㅗㅣ ㅛ ㅜ ㅜㅓ ㅜㅔ ㅜㅣ ㅠ ㅡ ㅡㅣ ㅣ".split(" ");
const FINALS = [
  "",
  ..."ㄱ ㄲ ㄱㅅ ㄴ ㄴㅈ ㄴㅎ ㄷ ㄹ ㄹㄱ ㄹㅁ ㄹㅂ ㄹㅅ ㄹㅌ ㄹㅍ ㄹㅎ ㅁ ㅂ ㅂㅅ ㅅ ㅆ ㅇ ㅈ ㅊ ㅋ ㅌ ㅍ ㅎ".split(" "),
];

/** Each 한글 syllable as `pick` makes it from its parts; anything else as it is. */
function bySyllable(text: string, pick: (initial: number, medial: number, final: number) => string): string {
  return [...text]
    .map((ch) => {
      const code = ch.charCodeAt(0) - 0xac00;
      if (code < 0 || code >= 11172) return ch;
      return pick(Math.floor(code / 588), Math.floor((code % 588) / 28), code % 28);
    })
    .join("");
}

const keystrokes = (text: string) => bySyllable(text, (i, m, f) => INITIALS[i] + MEDIALS[m] + FINALS[f]);
const initials = (text: string) => bySyllable(text, (i) => INITIALS[i]);
const normalize = (text: string) => text.toLowerCase().replace(/\s+/g, "");

/**
 * The items `query` (what follows the `/`) finds: by part of a name or an
 * alias, also while its last syllable is still being composed, or by the
 * initial consonants a name starts with ("ㅌㅅ" for 태스크).
 */
export function matchSlashItems(query: string): SlashItem[] {
  const q = normalize(query);
  if (q === "") return [...SLASH_ITEMS];
  const typed = keystrokes(q);
  return SLASH_ITEMS.filter((item) =>
    [item.name, ...item.aliases].some((word) => {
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
  if (line.type.spec.code) return false;
  if (range.from !== $from.start() || range.to !== $from.end()) return false;
  return !isTaskTitle($from);
}

/** Whether `$pos` is in a checkbox's own line, which is the 태스크's title. */
export function isTaskTitle($pos: ResolvedPos): boolean {
  return $pos.depth > 0 && $pos.node(-1).type.name === "taskItem" && $pos.index(-1) === 0;
}

export interface SlashMenuOptions {
  /** The list's rendering, set by the editor screen. Tiptap options need a default. */
  render: SuggestionOptions<SlashItem>["render"] | null;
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
    if (!render) return [];
    return [
      Suggestion<SlashItem>({
        editor: this.editor,
        pluginKey: SLASH_MENU_KEY,
        char: "/",
        startOfLine: true,
        allow: ({ state, range }) => slashAllowed(state, range),
        items: ({ query }) => matchSlashItems(query).filter(({ block }) => blocks?.includes(block) ?? true),
        render,
      }),
    ];
  },
});

/** Replace the typed `/…` with a block that needs nothing from the backend. */
export function insertSimpleBlock(
  editor: Editor,
  range: Range,
  block: Exclude<SlashBlock, "task" | "dailyLink" | "newNote" | "attachment">,
): void {
  const chain = editor.chain().focus().deleteRange(range);
  switch (block) {
    case "plainCheckbox":
      chain
        .setParagraph()
        .command(({ tr }) => makePlainCheckbox(tr))
        .run();
      return;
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
