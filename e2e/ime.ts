import type { CDPSession } from "@playwright/test";

/** Shows `text` as the syllables being composed, the way a Hangul keyboard does. */
export async function compose(ime: CDPSession, text: string): Promise<void> {
  await ime.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
}
