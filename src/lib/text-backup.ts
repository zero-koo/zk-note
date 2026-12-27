/**
 * A second copy, in IndexedDB, of the texts being typed that localStorage has (unsent-text.ts). Chrome writes
 * localStorage down up to a minute later, and killed before that it goes back to what it last wrote (ADR-0026). A field
 * needs its text at once, so localStorage stays the one that is read, and this only makes good what it lost.
 *
 * Every change moves a stamp on, in localStorage too. A copy with a later stamp than localStorage has is of a change
 * that was lost there, a text let go of as much as one typed. Otherwise localStorage is right, whatever the copy says.
 */

import { deviceDatabase } from "./device-db.ts";
import { keysUnder } from "./kept-at-once.ts";

/** What the keys of the texts in fields start with, and of those to the 대화. */
export const FIELD_TEXTS = "zk-note.unsent.";
export const CHAT_TEXTS = "zk-note.chat.unsent.";

const STORE = "texts";
interface Row {
  key: string;
  /** `""` once it is let go of. */
  text: string;
  stamp: number;
}
const store = deviceDatabase("zk-note-texts", { [STORE]: ["key"] });

const STAMP_KEY = "zk-note.texts-stamp";
const COPY_MS = 500;
/** The app opens without them after this long. */
const READ_MS = 3000;
/** By then localStorage is on disk without a text let go of. */
const LET_GO_MS = 24 * 60 * 60 * 1000;

const typedKeys = () => [FIELD_TEXTS, CHAT_TEXTS].flatMap(keysUnder);
const stampNow = () => Number(localStorage.getItem(STAMP_KEY) ?? 0);
const textNow = (key: string) => localStorage.getItem(key) ?? "";

const changed = new Set<string>();
let timer: ReturnType<typeof setTimeout> | undefined;

/** Leaves the row of another tab that has copied a later change. */
const putUnlessOlder = (row: Row) =>
  store((tx) => {
    const rows = tx.objectStore(STORE);
    const before = rows.get([row.key]) as IDBRequest<Row | undefined>;
    before.onsuccess = () => {
      if ((before.result?.stamp ?? 0) <= row.stamp) {
        rows.put(row);
      }
    };
  });

/**
 * Resolves once what changed until now is on disk. Rejects when some of it could not be written, which is tried again
 * with the next change.
 */
export async function copyTexts(): Promise<void> {
  clearTimeout(timer);
  timer = undefined;
  const keys = [...changed];
  changed.clear();
  const stamp = stampNow();
  await Promise.all(
    keys.map(async (key) => {
      try {
        await putUnlessOlder({ key, text: textNow(key), stamp });
      } catch (error) {
        changed.add(key);
        throw error;
      }
    }),
  );
}

const logFailure = (error: unknown) => console.error("쓰다 만 글의 사본을 이 기기에 남기지 못했습니다:", error);
/** Without waiting for more to change, where there may be no later. Never fails. */
export const copyTextsNow = (): void => void copyTexts().catch(logFailure);

/** Moves the stamp on, and returns it. */
export function nextStamp(): number {
  const stamp = Math.max(stampNow() + 1, Date.now());
  try {
    localStorage.setItem(STAMP_KEY, `${stamp}`);
  } catch (error) {
    logFailure(error);
  }
  return stamp;
}

/** Says that localStorage has another text under `key`, or none. */
export function textChanged(key: string): void {
  changed.add(key);
  nextStamp();
  if (textNow(key) === "") {
    copyTextsNow();
  } else {
    timer ??= setTimeout(copyTextsNow, COPY_MS);
  }
}

/** Every row, and drops those localStorage needs no more. */
function takeRows(tx: IDBTransaction): IDBRequest<Row[]> {
  const rows = tx.objectStore(STORE);
  const all = rows.getAll() as IDBRequest<Row[]>;
  all.addEventListener("success", () => {
    const isOld = (stamp: number) => stamp <= stampNow() && stamp < Date.now() - LET_GO_MS;
    for (const { key } of all.result.filter(({ text, stamp }) => text === "" && isOld(stamp))) {
      rows.delete([key]);
    }
  });
  return all;
}

/** Gives localStorage back what it lost. Must be done before any text is read or changed. Never rejects. */
export async function restoreTexts(): Promise<void> {
  try {
    // Read later than that, they would take the place of what is typed by then.
    const rows = await Promise.race([store(takeRows), new Promise<undefined>((done) => setTimeout(done, READ_MS))]);
    if (rows === undefined) {
      throw new Error("no answer");
    }
    const kept = stampNow();
    for (const { key, text, stamp } of rows) {
      if (stamp > kept && text === "") {
        localStorage.removeItem(key);
      } else if (stamp > kept) {
        localStorage.setItem(key, text);
      }
    }
    // A page that ended may not have copied its last change.
    const copies = new Map(rows.map(({ key, text }) => [key, text]));
    for (const key of new Set([...copies.keys(), ...typedKeys()])) {
      if (copies.get(key) !== textNow(key)) {
        changed.add(key);
      }
    }
    const last = Math.max(kept, ...rows.map(({ stamp }) => stamp));
    if (last > kept) {
      localStorage.setItem(STAMP_KEY, `${last}`);
    }
    await copyTexts();
  } catch (error) {
    console.error("쓰다 만 글의 사본을 읽지 못했습니다:", error);
  }
}

/**
 * For a logout, which began at `stamp`: localStorage has no text at once, and what this returns waits for the copies to
 * have none. A copy with a later stamp is of what was typed after it, by whoever logged in next. Never rejects.
 */
export async function forgetTexts(stamp: number): Promise<void> {
  const keys = typedKeys();
  for (const key of keys) {
    localStorage.removeItem(key);
  }
  changed.clear();
  // That a text was let go of stays: localStorage may yet lose that it was.
  const letGo = (tx: IDBTransaction) => {
    const rows = tx.objectStore(STORE);
    const all = rows.getAll() as IDBRequest<Row[]>;
    all.addEventListener("success", () => {
      const later = new Set(all.result.filter((row) => row.stamp > stamp).map(({ key }) => key));
      for (const key of [...keys, ...all.result.map((row) => row.key)].filter((each) => !later.has(each))) {
        rows.put({ key, text: "", stamp });
      }
    });
  };
  await store(letGo).catch((error: unknown) => console.error("쓰다 만 글의 사본을 지우지 못했습니다:", error));
}
