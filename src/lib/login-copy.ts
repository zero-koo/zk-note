/**
 * A second copy, in IndexedDB, of the auth library's tokens in localStorage (ADR-0058). Chrome writes localStorage down
 * up to a minute later, and killed before that it goes back to tokens from before. The server takes those that were
 * renewed once since, and ends the session over older ones.
 *
 * localStorage stays the one that is read and that tabs share, those still on a version before this one too. The copy
 * only makes good what it lost, told by a stamp as in text-backup.ts: a copy with a later stamp than localStorage has is
 * of a change that was lost there, a logout as much as a login. Otherwise localStorage is right.
 */

import type { TokenStorage } from "@convex-dev/auth/react";
import { dropTokens, SIGNING_OUT_KEY, tokenKey } from "./auth-tokens.ts";
import { deviceDatabase } from "./device-db.ts";

const STORE = "logins";
interface Row {
  url: string;
  /** Null once logged out. */
  tokens: { jwt: string; refresh: string } | null;
  stamp: number;
}
const store = deviceDatabase("zk-note-login", { [STORE]: ["url"] });

const STAMP_KEY = "zk-note.login-stamp";
/** The app opens on what localStorage has after this long. */
const READ_MS = 3000;

const stampNow = () => Number(localStorage.getItem(STAMP_KEY) ?? 0);

function tokensNow(url: string): Row["tokens"] {
  const jwt = localStorage.getItem(tokenKey("JWT", url));
  const refresh = localStorage.getItem(tokenKey("RefreshToken", url));
  return jwt === null || refresh === null ? null : { jwt, refresh };
}

/** Leaves the row of a later change, by another tab or a login after the logout that is finished again. */
const putUnlessOlder = (row: Row) =>
  store((tx) => {
    const rows = tx.objectStore(STORE);
    const before = rows.get([row.url]) as IDBRequest<Row | undefined>;
    before.onsuccess = () => {
      if ((before.result?.stamp ?? 0) <= row.stamp) {
        rows.put(row);
      }
    };
  });

// Of the error only: it never holds a token.
const logFailure = (error: unknown) => console.error("로그인의 사본을 이 기기에 남기지 못했습니다:", error);

/** Copies what localStorage has now. Never rejects. */
async function copyLogin(url: string): Promise<void> {
  // A refresh answered in the middle of a logout must not outlive it: `forgetLogin` has the last word.
  if (localStorage.getItem(SIGNING_OUT_KEY) !== null) {
    return;
  }
  try {
    const stamp = Math.max(stampNow() + 1, Date.now());
    localStorage.setItem(STAMP_KEY, `${stamp}`);
    await putUnlessOlder({ url, tokens: tokensNow(url), stamp });
  } catch (error) {
    logFailure(error);
  }
}

/** Gives localStorage back what it lost. Never rejects. */
async function restoreLogin(url: string): Promise<void> {
  try {
    const read = store((tx) => tx.objectStore(STORE).get([url]) as IDBRequest<Row | undefined>, "readonly");
    const late = Symbol("late");
    const row = await Promise.race([read, new Promise<typeof late>((done) => setTimeout(() => done(late), READ_MS))]);
    if (row === late) {
      throw new Error("no answer");
    }
    if (row && row.stamp > stampNow()) {
      if (row.tokens === null) {
        dropTokens(url);
      } else {
        localStorage.setItem(tokenKey("JWT", url), row.tokens.jwt);
        localStorage.setItem(tokenKey("RefreshToken", url), row.tokens.refresh);
      }
      localStorage.setItem(STAMP_KEY, `${row.stamp}`);
    } else if (row?.tokens?.refresh !== tokensNow(url)?.refresh) {
      // Of a login or logout by a version before this one, or one whose page ended before it was copied.
      void copyLogin(url);
    }
  } catch (error) {
    console.error("로그인의 사본을 읽지 못했습니다:", error);
  }
}

/** For a logout that began at `stamp`. What the answer waits for leaves no token here either. Never rejects. */
export async function forgetLogin(url: string, stamp: number): Promise<void> {
  await putUnlessOlder({ url, tokens: null, stamp }).catch(logFailure);
}

/** localStorage as the auth library is given it. Nothing is read from it before it has back what it lost. */
export function loginStorage(url: string): TokenStorage {
  const restored = restoreLogin(url);
  /** The library changes this one last, and does not wait: the server takes the tokens before, too. */
  const copyAfter = (key: string) => {
    if (key === tokenKey("RefreshToken", url)) {
      void copyLogin(url);
    }
  };
  const storage: TokenStorage = {
    async getItem(key) {
      await restored;
      return localStorage.getItem(key);
    },
    setItem(key, value) {
      localStorage.setItem(key, value);
      copyAfter(key);
    },
    removeItem(key) {
      localStorage.removeItem(key);
      copyAfter(key);
    },
  };
  // The library follows other tabs by the events of the storage it was given, and those come from localStorage.
  globalThis.addEventListener("storage", ({ key, newValue, storageArea }) => {
    if (storageArea === localStorage && key === tokenKey("JWT", url)) {
      globalThis.dispatchEvent(Object.assign(new Event("storage"), { key, newValue, storageArea: storage }));
    }
  });
  return storage;
}
