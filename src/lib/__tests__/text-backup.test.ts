/** What localStorage lost of the texts being typed comes back, and nothing that was let go of does (zk-note#203). */
import "fake-indexeddb/auto";
import { afterEach, expect, it, vi } from "vitest";
import { copyTexts, forgetTexts, restoreTexts } from "../text-backup.ts";
import { isTextKept, keepText } from "../unsent-text.ts";

const [KEY, OTHER] = ["zk-note.unsent.u1.capture", "zk-note.unsent.u2.comment.t1"];

/** Chrome was killed: localStorage is as it was when `saved` was taken. */
const diskNow = () => Object.entries({ ...localStorage }) as [string, string][];
function killedWith(saved: [string, string][]): void {
  localStorage.clear();
  for (const [key, value] of saved) {
    localStorage.setItem(key, value);
  }
}

afterEach(async () => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  localStorage.clear();
  await forgetTexts();
});

it("gives back what was typed since, whoever's it is", async () => {
  keepText(KEY, "첫 글");
  const saved = diskNow();
  keepText(KEY, "고친 글");
  keepText(OTHER, "다른 사용자의 글");
  await copyTexts();
  killedWith(saved);
  await restoreTexts();
  expect(isTextKept(KEY, "고친 글")).toBe(true);
  expect(isTextKept(OTHER, "다른 사용자의 글")).toBe(true);
});

it("has a copy while typing goes on, without being asked", async () => {
  keepText(KEY, "치");
  for (let i = 0; i < 4; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    keepText(KEY, `치던 글 ${i}`);
  }
  killedWith([]);
  await restoreTexts();
  expect(localStorage.getItem(KEY)).toMatch(/^치던 글/u);
});

it("does not bring back what was let go of, on disk or not", async () => {
  keepText(KEY, "보낸 글");
  await copyTexts();
  const saved = diskNow();
  keepText(KEY, "");
  await copyTexts();
  await restoreTexts();
  expect(isTextKept(KEY, "")).toBe(true);
  killedWith(saved);
  await restoreTexts();
  expect(isTextKept(KEY, "")).toBe(true);
});

it("leaves what localStorage has when the copy is behind it, and copies that", async () => {
  keepText(KEY, "첫 글");
  await copyTexts();
  const behind = diskNow();
  keepText(KEY, "마지막 글");
  keepText(OTHER, "처음 쓴 글");
  // The page ended before it was copied, and the next one starts.
  vi.resetModules();
  const next = await import("../text-backup.ts");
  await next.restoreTexts();
  expect(isTextKept(KEY, "마지막 글")).toBe(true);
  killedWith(behind);
  await restoreTexts();
  expect(isTextKept(KEY, "마지막 글")).toBe(true);
  expect(isTextKept(OTHER, "처음 쓴 글")).toBe(true);
});

it("copies in another tab what this one let go of without bringing it back", async () => {
  keepText(KEY, "두 탭의 글");
  await copyTexts();
  const saved = diskNow();
  vi.resetModules();
  const other = await import("../unsent-text.ts");
  const otherBackup = await import("../text-backup.ts");
  other.keepText(KEY, "두 탭의 글.");
  keepText(KEY, "");
  await Promise.all([copyTexts(), otherBackup.copyTexts()]);
  killedWith(saved);
  await restoreTexts();
  expect(isTextKept(KEY, "")).toBe(true);
});

it("keeps the later of two copies when the earlier is written after it", async () => {
  vi.resetModules();
  const late = await import("../unsent-text.ts");
  const { copyTexts: copyLate } = await import("../text-backup.ts");
  late.keepText(KEY, "앞의 글");
  const before = diskNow();
  keepText(KEY, "뒤의 글");
  await copyTexts();
  // As the other tab saw localStorage before.
  killedWith(before);
  await copyLate();
  killedWith([]);
  await restoreTexts();
  expect(isTextKept(KEY, "뒤의 글")).toBe(true);
});

it("gives back nothing after a logout", async () => {
  keepText(KEY, "쓰던 글");
  await copyTexts();
  await forgetTexts();
  killedWith([]);
  await restoreTexts();
  expect(isTextKept(KEY, "")).toBe(true);
});

it("forgets in a day that a text was let go of, once localStorage has too", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-01T00:00:00Z") });
  keepText(KEY, "글");
  keepText(KEY, "");
  await copyTexts();
  const rows = async () =>
    await new Promise<number>((resolve) => {
      const request = indexedDB.open("zk-note-texts");
      request.onsuccess = () => {
        const count = request.result.transaction("texts").objectStore("texts").count();
        count.onsuccess = () => {
          request.result.close();
          resolve(count.result);
        };
      };
    });
  await restoreTexts();
  expect(await rows()).toBe(1);
  vi.setSystemTime(new Date("2026-12-02T00:00:01Z"));
  await restoreTexts();
  expect(await rows()).toBe(0);
});

it("keeps typing where there is no IndexedDB", async () => {
  const said = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(indexedDB, "open").mockImplementation(() => {
    throw new DOMException("no", "SecurityError");
  });
  vi.resetModules();
  const { keepText: keep } = await import("../unsent-text.ts");
  const backup = await import("../text-backup.ts");
  await backup.restoreTexts();
  expect(keep(KEY, "치던 글")).toBe(true);
  await expect(backup.copyTexts()).rejects.toThrow("no");
  expect(isTextKept(KEY, "치던 글")).toBe(true);
  expect(said).toHaveBeenCalled();
});
