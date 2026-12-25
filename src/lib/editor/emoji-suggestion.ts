/** Finding an emoji by typing `:…` in the editor. What it puts in is text, with the marks of what it takes the place of. */

import { type Editor, Extension, type Range } from "@tiptap/core";
import { isHistoryTransaction } from "@tiptap/pm/history";
import type { ResolvedPos } from "@tiptap/pm/model";
import { PluginKey, type Transaction } from "@tiptap/pm/state";
import { Suggestion, type SuggestionOptions } from "@tiptap/suggestion";
import { emojiBeingTyped } from "../emoji/emoji.ts";
import { asOwnStep } from "./own-step.ts";
import { findLinkQuery, isInCode } from "./wiki-link.ts";

export const EMOJI_KEY = new PluginKey("emojiSuggestion");

export function insertEmoji(editor: Editor, { from, to }: Range, char: string): void {
  asOwnStep(editor, () => {
    editor.view.dispatch(editor.state.tr.insertText(char, from, to).scrollIntoView());
    editor.view.focus();
  });
}

/** An edit the 사용자 makes, not one undone or one the app brings in, which it keeps out of the history. */
const isTyping = (tr: Transaction) => tr.docChanged && tr.getMeta("addToHistory") !== false && !isHistoryTransaction(tr);

/** The `:…` the cursor is at the end of. One in the name of a 노트 to link to is the `[[` list's. */
function findEmojiQuery($position: ResolvedPos): { range: Range; query: string; text: string } | null {
  const { parent, parentOffset, pos } = $position;
  if (!parent.isTextblock || isInCode($position) || findLinkQuery($position)) {
    return null;
  }
  const line = parent.textBetween(0, parentOffset, null, ({ type }) => (type.name === "hardBreak" ? "\n" : "\ufffc"));
  const typed = emojiBeingTyped(line);
  if (typed === null) {
    return null;
  }
  return {
    range: { from: $position.start() + typed.from, to: pos },
    query: typed.query,
    text: line.slice(typed.from),
  };
}

export interface EmojiSuggestionOptions {
  /** The list's rendering, set by the editor screen. Tiptap options need a default. */
  render: SuggestionOptions<never, string>["render"] | null;
}

export const EmojiSuggestion = Extension.create<EmojiSuggestionOptions>({
  name: "emojiSuggestion",

  addOptions() {
    return { render: null };
  },

  addProseMirrorPlugins() {
    const { render } = this.options;
    if (!render) {
      return [];
    }
    return [
      Suggestion<never, string>({
        editor: this.editor,
        pluginKey: EMOJI_KEY,
        char: ":",
        findSuggestionMatch: ({ $position }) => findEmojiQuery($position),
        // Nor does putting the cursor after a `:…` open it.
        shouldShow: ({ editor, transaction }) => isTyping(transaction) || EMOJI_KEY.getState(editor.state)?.active === true,
        render,
        command: ({ editor, range, props: char }) => insertEmoji(editor, range, char),
      }),
    ];
  },
});
