/** What localStorage lost of the login comes back, and no login that was over does (zk-note#205). */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { tokenKey } from "../auth-tokens.ts";
import { keysUnder } from "../kept-at-once.ts";
import { forgetLogin, loginStorage } from "../login-copy.ts";
import { finishSignOut } from "../sign-out.ts";

let url: string;
let opened = 0;
beforeEach(() => {
  // Each its own deployment, so that none finds the copy of another.
  opened += 1;
  url = `https://deployment-${opened}.example`;
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  localStorage.clear();
});

const refreshKey = () => tokenKey("RefreshToken", url);
const refresh = () => localStorage.getItem(refreshKey());
/** As the library stores what a login or a refresh gave it. */
async function store(name: string, storage = loginStorage(url)): Promise<void> {
  await storage.setItem(tokenKey("JWT", url), `jwt ${name}`);
  await storage.setItem(refreshKey(), name);
  await written();
}
async function drop(storage = loginStorage(url)): Promise<void> {
  await storage.removeItem(tokenKey("JWT", url));
  await storage.removeItem(refreshKey());
  await written();
}
/** By a version that knows nothing of the copy. */
function storeAsBefore(name: string): void {
  localStorage.setItem(tokenKey("JWT", url), `jwt ${name}`);
  localStorage.setItem(refreshKey(), name);
}
const written = () => new Promise((resolve) => setTimeout(resolve, 50));
/** Opens the app, and answers with the refresh token the library reads. */
const open = async () => await loginStorage(url).getItem(refreshKey());

/** Chrome was killed: localStorage is as it was when `saved` was taken. */
const diskNow = () => keysUnder("").map((key): [string, string] => [key, localStorage.getItem(key) ?? ""]);
function killedWith(saved: [string, string][]): void {
  localStorage.clear();
  for (const [key, value] of saved) {
    localStorage.setItem(key, value);
  }
}

it("gives back both tokens of the last refresh", async () => {
  await store("first");
  const saved = diskNow();
  await store("second");
  await store("third");
  killedWith(saved);
  expect(await open()).toBe("third");
  expect(localStorage.getItem(tokenKey("JWT", url))).toBe("jwt third");
});

it("gives back a login of which nothing was written", async () => {
  await store("first");
  killedWith([]);
  expect(await open()).toBe("first");
});

it("copies the login of a version before this one", async () => {
  storeAsBefore("before");
  expect(await open()).toBe("before");
  await written();
  killedWith([]);
  expect(await open()).toBe("before");
});

it("leaves alone what a tab of a version before this one has stored since", async () => {
  await store("first");
  storeAsBefore("by the other tab");
  expect(await open()).toBe("by the other tab");
});

it("does not bring back a login that a tab of a version before this one has ended", async () => {
  await store("first");
  localStorage.removeItem(tokenKey("JWT", url));
  localStorage.removeItem(refreshKey());
  expect(await open()).toBeNull();
});

it("does not bring back a session the server has ended, whichever of the two is behind", async () => {
  await store("first");
  const saved = diskNow();
  await drop();
  expect(await open()).toBeNull();
  killedWith(saved);
  expect(await open()).toBeNull();
  expect(refresh()).toBeNull();
});

it("does not bring back a login that was logged out of", async () => {
  await store("first");
  const saved = diskNow();
  await forgetLogin(url, Date.now() + 1);
  killedWith(saved);
  expect(await open()).toBeNull();
});

it("does not copy a refresh that is answered during a logout", async () => {
  localStorage.setItem("zk-note.signing-out", `${Date.now()}`);
  await store("late");
  killedWith([]);
  expect(await open()).toBeNull();
});

it("keeps a login made after a logout whose mark came back", async () => {
  await store("first");
  localStorage.setItem("zk-note.signing-out", `${Date.now()}`);
  const saved = diskNow();
  finishSignOut(url);
  await store("after the logout");
  killedWith(saved);
  finishSignOut(url);
  expect(await open()).toBe("after the logout");
});

it("opens on what localStorage has when IndexedDB fails, or does not answer in 3 seconds", async () => {
  const failures = vi.spyOn(console, "error").mockReturnValue();
  storeAsBefore("kept");
  const transaction = vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementation(() => {
    throw new Error("broken");
  });
  expect(await open()).toBe("kept");
  // One that never completes.
  transaction.mockReturnValue({ objectStore: () => ({ get: () => ({}) }) } as unknown as IDBTransaction);
  vi.useFakeTimers();
  const read = open();
  await vi.advanceTimersByTimeAsync(3000);
  expect(await read).toBe("kept");
  expect(failures).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(failures.mock.calls)).not.toContain("kept");
});

it("tells the library of a token another tab has stored, as of the storage it was given", () => {
  const storage = loginStorage(url);
  const heard: (string | null)[] = [];
  const listen = (event: StorageEvent) => {
    if ((event.storageArea as unknown) === storage) {
      heard.push(event.key, event.newValue);
    }
  };
  globalThis.addEventListener("storage", listen);
  const change = { newValue: "theirs", storageArea: localStorage };
  globalThis.dispatchEvent(new StorageEvent("storage", { key: tokenKey("JWT", url), ...change }));
  globalThis.dispatchEvent(new StorageEvent("storage", { key: "zk-note.other", ...change }));
  globalThis.removeEventListener("storage", listen);
  expect(heard).toEqual([tokenKey("JWT", url), "theirs"]);
});
