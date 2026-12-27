/** What 적기 saved, until one tab has put it in (ADR-0056). */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, expect, it, vi } from "vitest";
import type { Capture } from "../platform/types.ts";

const capture = (id: string, at: number): Capture => ({ id, text: id, to: "daily", date: "2026-12-27", at });
/** Another tab: the same storage and locks, and a memory of its own. */
const openTab = async () => {
  vi.resetModules();
  return await import("../kept-captures.ts");
};
beforeEach(() => {
  localStorage.clear();
  globalThis.indexedDB = new IDBFactory();
});

const idsIn = async ({ keptCaptures }: Awaited<ReturnType<typeof openTab>>, userId = "user") =>
  (await keptCaptures.waiting(userId)).map(({ id }) => id);
/** As a version before kept it. */
const keepAsBefore = (of: Capture) => localStorage.setItem(`zk-note.captures.user.${of.id}`, JSON.stringify(of));

it("gives them to their 사용자, oldest first, until they are put in", async () => {
  const tab = await openTab();
  await tab.keepCapture("user", capture("a 빵", 2));
  await tab.keepCapture("user", capture("b 우유", 1));
  await tab.keepCapture("other", capture("남의 것", 0));
  expect(await idsIn(tab)).toEqual(["b 우유", "a 빵"]);
  await tab.keptCaptures.remove("user", "b 우유");
  expect(await idsIn(tab)).toEqual(["a 빵"]);
});

it("gives each to one tab only, however often that asks", async () => {
  const [one, two] = [await openTab(), await openTab()];
  await one.keepCapture("user", capture("우유", 1));
  expect(await Promise.all([idsIn(one), idsIn(one), idsIn(two)])).toEqual([["우유"], ["우유"], []]);
  await one.keptCaptures.remove("user", "우유");
  expect(await idsIn(two)).toEqual([]);
});

it("shows all of a 사용자's to any tab, and tells the others of one it takes away", async () => {
  const [one, two] = [await openTab(), await openTab()];
  await one.keepCapture("user", capture("빵", 2));
  await one.keepCapture("user", capture("우유", 1));
  await one.keepCapture("other", capture("남의 것", 0));
  await idsIn(one);
  const looks = vi.fn();
  const stop = one.keptCaptures.onChanged(looks);
  expect((await two.keptCaptures.all("user")).map(({ id }) => id)).toEqual(["우유", "빵"]);

  await two.keptCaptures.remove("user", "우유");
  await vi.waitFor(() => expect(looks).toHaveBeenCalledOnce());
  expect(await idsIn(one)).toEqual(["빵"]);
  stop();
});

it("has what a version before kept, among the rest, and lets go of it for good", async () => {
  const tab = await openTab();
  await tab.keepCapture("user", capture("빵", 2));
  keepAsBefore(capture("우유", 1));
  expect((await tab.keptCaptures.all("user")).map(({ id }) => id)).toEqual(["우유", "빵"]);
  expect(await Promise.all([idsIn(tab), idsIn(tab)])).toEqual([
    ["우유", "빵"],
    ["우유", "빵"],
  ]);
  expect(localStorage.length).toBe(0);
  await tab.keptCaptures.remove("user", "우유");
  expect(await idsIn(await openTab())).toEqual([]);
  expect(await idsIn(tab)).toEqual(["빵"]);
});

it("still has it when it cannot be moved", async () => {
  keepAsBefore(capture("우유", 1));
  const tab = await openTab();
  const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
    throw new DOMException("full", "QuotaExceededError");
  });
  const told = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await idsIn(tab)).toEqual(["우유"]);
  expect(localStorage.length).toBe(1);
  put.mockRestore();
  told.mockRestore();
});
