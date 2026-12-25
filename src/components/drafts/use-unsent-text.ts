import { useMemo, useSyncExternalStore } from "react";
import { isSending, readText, sendOnce, sentText, unsentKey, watchText, writeText } from "~/lib/unsent-text.ts";
import { useDrafts } from "./DraftsProvider.tsx";
import { useNewIds } from "./new-ids.ts";

/** Part of the key the text is kept under: a renamed one leaves what was typed behind. */
export type UnsentField =
  "comment" | "criterion" | "linkUrl" | "linkTitle" | "task" | "projectTask" | "dayTask" | "project" | "template" | "token";

export interface UnsentText {
  text: string;
  write: (text: string) => void;
  /** `text` was sent, whether or not the field is still on the page. */
  sent: (text: string) => void;
  /** Has `post` send the text, which is `sent` once it answers, unless it is on its way already. */
  send: (post: (text: string) => Promise<unknown>) => void;
  /** Whether the text is on its way, sent before the field was left or since. */
  isSending: boolean;
}

/**
 * The text of a field that only a button or Enter saves. It is there again
 * when the 사용자 comes back.
 *
 * @param field  Which field it is, the same wherever it is shown.
 * @param of  The id of what it is about, if of one thing. A local one will do.
 */
export function useUnsentText(field: UnsentField, of?: string): UnsentText {
  const { userId } = useDrafts();
  const { idOf, keyOf } = useNewIds();
  const keyFor = (id: string) => unsentKey(userId, of === undefined ? field : `${field}.${id}`);
  const key = keyFor(idOf(of ?? ""));
  // Written before what it is about had its real id.
  const oldKey = keyFor(keyOf(of ?? ""));
  const texts = useMemo(() => {
    const keys = [...new Set([key, oldKey])];
    const read = () => keys.map(readText).find((text) => text !== "") ?? "";
    const sent = (text: string) => keys.forEach((each) => sentText(each, text));
    return {
      read,
      sent,
      watch: (watcher: () => void) => {
        const stops = keys.map((each) => watchText(each, watcher));
        return () => stops.forEach((stop) => stop());
      },
      write: (text: string) => {
        if (oldKey !== key) {
          writeText(oldKey, "");
        }
        writeText(key, text);
      },
      isSending: () => isSending(key, read()),
      send: (post: (text: string) => Promise<unknown>) => {
        const text = read();
        void sendOnce(key, text, (trimmed) => post(trimmed).then(() => sent(text))).catch(() => {});
      },
    };
  }, [key, oldKey]);
  const text = useSyncExternalStore(texts.watch, texts.read, texts.read);
  const isOnItsWay = useSyncExternalStore(texts.watch, texts.isSending, texts.isSending);
  return { text, write: texts.write, sent: texts.sent, send: texts.send, isSending: isOnItsWay };
}
