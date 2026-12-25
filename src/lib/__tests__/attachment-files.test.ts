/** The files of 첨부 kept on this device (ADR-0026), over a storage in memory. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryFileStorage } from "~/test-cache-storage.ts";
import { createAttachmentFiles, NO_URL, READ_MS, STALL_MS, withUnsentFiles } from "../attachment-files.ts";

const MB = 1024 * 1024;
const fetchMock = vi.fn();
let storage: ReturnType<typeof memoryFileStorage>;
let clock = 0;

beforeEach(() => {
  storage = memoryFileStorage();
  fetchMock.mockReset().mockImplementation(async (url: string) => new Response(`${url} 의 내용`));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const open = (owner = "alice") =>
  createAttachmentFiles(owner, storage, {
    now: () => {
      clock += 1;
      return clock;
    },
  });
const remote = (id: string, size = 10) => ({ _id: id, url: `https://files.example/${id}`, size });
const keptIds = () => storage.files.map(({ id }) => id);
/** The server answers with files said to be this large. */
function serveFilesOf(size: number) {
  vi.stubGlobal(
    "Blob",
    class {
      size = size;
    },
  );
  fetchMock.mockImplementation(async () => new Response("내용"));
}

describe("the files of 첨부", () => {
  it("are asked for once, and read from this device from then on", async () => {
    const files = open();
    const [first, twin] = await Promise.all([files.fetch(remote("a")), files.fetch(remote("a"))]);
    expect(await first!.text()).toBe("https://files.example/a 의 내용");
    expect(await twin!.text()).toBe("https://files.example/a 의 내용");

    fetchMock.mockRejectedValue(new TypeError("offline"));
    const next = open();
    expect(await next.has("a")).toBe(true);
    expect(await (await next.fetch(remote("a")))!.text()).toBe("https://files.example/a 의 내용");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("give way to those not uploaded yet, at once and from then on", async () => {
    serveFilesOf(50 * MB);
    const files = open();
    for (let i = 0; i < 4; i++) {
      await files.fetch(remote(`f${i}`));
    }
    files.leaveRoom(350 * MB);
    await vi.waitFor(() => expect(keptIds()).toEqual(["f1", "f2", "f3"]));
    await files.fetch(remote("new"));
    expect(keptIds()).toEqual(["f2", "f3", "new"]);
  });

  it("not uploaded yet are read where they wait, and by either id once they are", async () => {
    const LOCAL = "local-00000000-0000-4000-8000-000000000000";
    const names = new Map<string, string>();
    const waiting = new Map([[LOCAL, new Blob(["그림"])]]);
    const seen = open();
    const files = withUnsentFiles(seen, { idOf: (id) => names.get(id) ?? id, file: async (id) => waiting.get(id) });
    expect(await (await files.fetch({ _id: LOCAL, url: NO_URL, size: 6 }))!.text()).toBe("그림");
    expect(await files.has(LOCAL)).toBe(true);

    seen.keep("a", waiting.get(LOCAL)!);
    names.set(LOCAL, "a");
    waiting.clear();
    expect(await (await files.read(LOCAL))!.text()).toBe("그림");
    expect(await (await files.read("a"))!.text()).toBe("그림");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("take 500MB together, the longest unseen going first", async () => {
    serveFilesOf(50 * MB);
    const files = open();
    for (let i = 0; i < 10; i++) {
      await files.fetch(remote(`f${i}`));
    }
    await files.read("f0");
    expect(keptIds()).toHaveLength(10);

    await files.fetch(remote("new"));
    expect(keptIds()).toHaveLength(10);
    expect(keptIds()).not.toContain("f1");
    expect(keptIds()).toEqual(expect.arrayContaining(["f0", "f2", "new"]));
  });

  it("over 50MB are not even asked for, nor kept when they turn out so", async () => {
    const files = open();
    expect(await files.fetch(remote("large", 50 * MB + 1))).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();

    serveFilesOf(50 * MB + 1);
    await files.fetch(remote("lied"));
    expect(keptIds()).toEqual([]);
  });

  it("are there to show when this device can keep nothing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const act of ["open", "read", "has", "put", "remove"] as const) {
      vi.spyOn(storage, act).mockRejectedValue(new DOMException("full", "QuotaExceededError"));
    }
    const files = open();
    expect(await (await files.fetch(remote("a")))!.text()).toBe("https://files.example/a 의 내용");
    expect(await files.has("a")).toBe(false);
    files.remove("a");
  });

  it("are undefined when the server cannot be reached or refuses, and asked for again next time", async () => {
    const files = open();
    fetchMock.mockRejectedValueOnce(new TypeError("offline"));
    expect(await files.fetch(remote("a"))).toBeUndefined();
    fetchMock.mockResolvedValueOnce(new Response("", { status: 404 }));
    expect(await files.fetch(remote("a"))).toBeUndefined();
    expect(keptIds()).toEqual([]);
    expect(await files.fetch(remote("a"))).toBeDefined();
  });

  it("are not waited for once they stop coming, so the next try is a new one", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementationOnce(
      (_url: string, { signal }: RequestInit) =>
        new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason))),
    );
    const files = open();
    const stalled = files.fetch(remote("a"));
    await vi.advanceTimersByTimeAsync(STALL_MS);
    expect(await stalled).toBeUndefined();
    expect(await files.fetch(remote("a"))).toBeDefined();
    vi.useRealTimers();
  });

  it("come from the server when this device does not answer", async () => {
    vi.useFakeTimers();
    vi.spyOn(storage, "read").mockReturnValue(new Promise(() => {}));
    const got = open().fetch(remote("a"));
    await vi.advanceTimersByTimeAsync(READ_MS);
    expect(await got).toBeDefined();
    vi.useRealTimers();
  });

  it("are not kept when the 사용자 has logged out before they are in", async () => {
    let answer = (_: Response) => {};
    fetchMock.mockReturnValue(
      new Promise<Response>((resolve) => {
        answer = resolve;
      }),
    );
    const files = open();
    const got = files.fetch(remote("a"));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    files.close();
    answer(new Response("내용"));
    await got;
    expect(keptIds()).toEqual([]);
  });
});
