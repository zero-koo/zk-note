/** What the device keeps of what the 사용자 saw (ADR-0026), over a storage in memory. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryCacheStorage } from "~/test-cache-storage.ts";
import { createDeviceCache, WRITE_DELAY_MS } from "../device-cache.ts";

const MB = 1024 * 1024;
let storage: ReturnType<typeof memoryCacheStorage>;

beforeEach(() => {
  vi.useFakeTimers();
  storage = memoryCacheStorage();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** The cache as the app opens it anew. */
async function open(owner = "v1|alice", options?: { maxBytes?: number }) {
  const cache = createDeviceCache(owner, storage, options);
  await cache.ready;
  return cache;
}
const written = () => vi.advanceTimersByTimeAsync(WRITE_DELAY_MS);
const storedKeys = () => storage.rows.map(({ key }) => key).sort();

describe("the device cache", () => {
  it("gives back on the next start what was put, the same object each time", async () => {
    const first = await open();
    first.put("note", { title: "회의", at: 3n });
    await written();

    const next = await open();
    expect(next.get("note")).toEqual({ title: "회의", at: 3n });
    expect(next.get("note")).toBe(next.get("note"));
    expect(next.get("other")).toBeUndefined();
  });

  it("holds 50MB of UTF-8, and past it drops what was seen longest ago", async () => {
    const cache = await open();
    // 3 bytes a letter, 2 for the quotes: 17MB each, so the third goes over.
    const text = "가".repeat((17 * MB) / 3);
    cache.put("first", text);
    cache.put("second", text);
    await written();
    expect(storedKeys()).toEqual(["first", "second"]);

    cache.put("third", text);
    await written();
    expect(storedKeys()).toEqual(["second", "third"]);
    expect(cache.get("first")).toBeUndefined();
  });

  it("leaves room for the unsent edits, dropping what was seen longest ago for them", async () => {
    const cache = await open(undefined, { maxBytes: 25 });
    cache.put("a", "12345678");
    cache.put("b", "12345678");
    await written();
    expect(storedKeys()).toEqual(["a", "b"]);

    cache.leaveRoom(10);
    await written();
    expect(storedKeys()).toEqual(["b"]);
  });

  it("counts what is only read back as seen, across starts", async () => {
    const options = { maxBytes: 25 };
    const first = await open(undefined, options);
    first.put("a", "12345678");
    first.put("b", "12345678");
    await written();

    const next = await open(undefined, options);
    next.touch("a");
    await written();
    const last = await open(undefined, options);
    last.put("c", "12345678");
    await written();
    expect(storedKeys()).toEqual(["a", "c"]);
  });

  it("gives what the server said last first, whatever was read back since, across starts", async () => {
    const first = await open();
    first.put("tasks|a", "옛 제목");
    first.put("tasks|b", "새 제목");
    await written();

    const next = await open();
    next.touch("tasks|a");
    expect(next.all("tasks|").map(({ value }) => value)).toEqual(["새 제목", "옛 제목"]);
    await written();
    expect((await open()).all("tasks|").map(({ value }) => value)).toEqual(["새 제목", "옛 제목"]);
  });

  it("counts what the server was only expected to say as older than any answer", async () => {
    const cache = await open();
    cache.put("tasks|list", "다른 곳에서 바꾼 제목");
    cache.expect("tasks|made", "만들 때의 제목");
    cache.expect("tasks|list", "만들 때의 제목");
    expect(cache.all("tasks|").map(({ value }) => value)).toEqual(["다른 곳에서 바꾼 제목", "만들 때의 제목"]);
  });

  it("starts empty for another 사용자, another session and another version, and deletes the last one's rows", async () => {
    for (const owner of ["v1|bob", "v1|alice|session2", "v2|alice"]) {
      const last = await open("v1|alice");
      last.put("note", "앨리스의 글");
      await written();
      expect(storage.rows).toHaveLength(1);

      const cache = await open(owner);
      expect(cache.get("note")).toBeUndefined();
      expect(storage.rows).toEqual([]);
    }
  });

  it("writes nothing once closed, not even what was already waiting", async () => {
    const cache = await open();
    cache.put("before", "글");
    cache.close();
    cache.put("after", "글");
    await written();
    expect(storage.rows).toEqual([]);
  });

  it("keeps a value that arrives while the stored rows are still being read", async () => {
    const first = await open();
    first.put("note", "옛 글");
    await written();

    const cache = createDeviceCache("v1|alice", storage);
    cache.put("note", "새 글");
    await cache.ready;
    expect(cache.get("note")).toBe("새 글");
    await written();
    expect((await open()).get("note")).toBe("새 글");
  });

  it("forgets a value removed", async () => {
    const cache = await open();
    cache.put("note", "글");
    await written();
    cache.remove("note");
    await written();
    expect((await open()).get("note")).toBeUndefined();
  });

  it("works without a storage, for this run only", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    storage.open = () => Promise.reject(new Error("no storage"));
    storage.write = () => Promise.reject(new Error("no storage"));
    const cache = await open();
    cache.put("note", "글");
    await written();
    expect(cache.get("note")).toBe("글");
  });
});
