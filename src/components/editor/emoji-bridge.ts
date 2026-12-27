/**
 * What `EmojiList` lists for in an editor. Apart from the list, which the
 * shell mounts for the plain fields too: with this in it, opening the app
 * would fetch the editor.
 */

import { exitSuggestion, type SuggestionProps } from "@tiptap/suggestion";
import { EMOJI_KEY } from "~/lib/editor/emoji-suggestion.ts";
import type { EmojiSession } from "../emoji/EmojiList.tsx";
import { createSuggestionBridge } from "./suggestion-bridge.ts";

export function createEmojiBridge() {
  const { handleKeys, ...bridge } = createSuggestionBridge<SuggestionProps<never, string>, EmojiSession>((props) => ({
    query: props.query,
    rect: () => props.clientRect?.() ?? null,
    choose: (char) => props.command(char),
    close: () => exitSuggestion(props.editor.view, EMOJI_KEY),
  }));
  let takesKeys = false;
  return {
    ...bridge,
    handleKeys(handler: Parameters<typeof handleKeys>[0]) {
      takesKeys = handler !== null;
      handleKeys(handler);
    },
    /** Whether the list shows. There is a session from the `:` on, before it does. */
    takesKeys: () => takesKeys,
  };
}
