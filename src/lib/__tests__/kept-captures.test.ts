/** What 적기 saved, until one tab has put it in (ADR-0056). */
import { afterEach, expect, it, vi } from "vitest";
import type { Capture } from "../platform/types.ts";

const capture = (id: string, at: number): Capture => ({ id, text: id, to: "daily", date: "2026-12-27", at });
/** Another tab: the same storage and locks, and a memory of its own. */
const openTab = async () => {
  vi.resetModules();
  return await import("../kept-captures.ts");
};
afterEach(() => localStorage.clear());

const idsIn = async ({ keptCaptures }: Awaited<ReturnType<typeof openTab>>, userId = "user") =>
  (await keptCaptures.waiting(userId)).map(({ id }) => id);

it("gives them to their 사용자, oldest first, until they are put in", async () => {
  const tab = await openTab();
  tab.keepCapture("user", capture("빵", 2));
  tab.keepCapture("user", capture("우유", 1));
  tab.keepCapture("other", capture("남의 것", 0));
  expect(await idsIn(tab)).toEqual(["우유", "빵"]);
  await tab.keptCaptures.remove("user", "우유");
  expect(await idsIn(tab)).toEqual(["빵"]);
});

it("gives each to one tab only, however often that asks", async () => {
  const [one, two] = [await openTab(), await openTab()];
  one.keepCapture("user", capture("우유", 1));
  expect(await Promise.all([idsIn(one), idsIn(one), idsIn(two)])).toEqual([["우유"], ["우유"], []]);
  await one.keptCaptures.remove("user", "우유");
  expect(await idsIn(two)).toEqual([]);
});

it("shows all of a 사용자's to any tab, and takes away what another tab has", async () => {
  const [one, two] = [await openTab(), await openTab()];
  one.keepCapture("user", capture("빵", 2));
  one.keepCapture("user", capture("우유", 1));
  one.keepCapture("other", capture("남의 것", 0));
  await idsIn(one);
  const looks = vi.fn();
  const stop = one.keptCaptures.onChanged(looks);
  expect((await two.keptCaptures.all("user")).map(({ id }) => id)).toEqual(["우유", "빵"]);

  await two.keptCaptures.remove("user", "우유");
  // As the browser tells the other tabs.
  globalThis.dispatchEvent(new StorageEvent("storage", { key: "zk-note.captures.user.우유", newValue: null }));
  expect(looks).toHaveBeenCalledOnce();
  expect(await idsIn(one)).toEqual(["빵"]);
  stop();
});
