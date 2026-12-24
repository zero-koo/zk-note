import { useMemo, useSyncExternalStore } from "react";
import { readText, sentText, unsentKey, watchText, writeText } from "~/lib/unsent-text";
import { useDrafts } from "./DraftsProvider";
import { useNewIds } from "./new-ids";

/** Part of the key the text is kept under: a renamed one leaves what was typed behind. */
export type UnsentField =
  "comment" | "criterion" | "linkUrl" | "linkTitle" | "task" | "projectTask" | "dayTask" | "project" | "token";

export interface UnsentText {
  text: string;
  write: (text: string) => void;
  /** `text` was sent, whether or not the field is still on the page. */
  sent: (text: string) => void;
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
    return {
      read: () => keys.map(readText).find((text) => text !== "") ?? "",
      watch: (watcher: () => void) => {
        const stops = keys.map((each) => watchText(each, watcher));
        return () => stops.forEach((stop) => stop());
      },
      write: (text: string) => {
        if (oldKey !== key) writeText(oldKey, "");
        writeText(key, text);
      },
      sent: (text: string) => keys.forEach((each) => sentText(each, text)),
    };
  }, [key, oldKey]);
  const text = useSyncExternalStore(texts.watch, texts.read, texts.read);
  return { text, write: texts.write, sent: texts.sent };
}
