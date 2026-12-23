/** The files of 첨부 kept on this device (ADR-0026), over a storage in memory. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { memoryFileStorage } from "~/test-cache-storage";
import { createAttachmentFiles } from "../attachment-files";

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

const open = (owner = "alice") => createAttachmentFiles(owner, storage, { now: () => ++clock });
const remote = (id: string, size = 10) => ({ _id: id, url: `https://files.example/${id}`, size });
const keptIds = () => storage.files.map(({ id }) => id);
/** The server answers with files said to be this large. */
const serveFilesOf = (size: number) =>
  fetchMock.mockImplementation(async () => ({ ok: true, blob: async () => ({ size }) as Blob }));

describe("the files of 첨부", () => {
  it("are asked for once, and read from this device from then on", async () => {
    const files = open();
    const [first, twin] = await Promise.all([files.fetch(remote("a")), files.fetch(remote("a"))]);
    expect(await first!.text()).toBe("https://files.example/a 의 내용");
    expect(twin).toBe(first);

    fetchMock.mockRejectedValue(new TypeError("offline"));
    const next = open();
    expect(await next.has("a")).toBe(true);
    expect(await (await next.fetch(remote("a")))!.text()).toBe("https://files.example/a 의 내용");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("take 500MB together, the longest unseen going first", async () => {
    serveFilesOf(50 * MB);
    const files = open();
    for (let i = 0; i < 10; i++) await files.fetch(remote(`f${i}`));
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

  it("are nobody else's", async () => {
    await open("alice").fetch(remote("a"));
    const bobs = open("bob");
    expect(await bobs.has("a")).toBe(false);
    expect(await bobs.read("a")).toBeUndefined();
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

  it.each([
    ["the 사용자 has logged out", (files: ReturnType<typeof open>) => files.close()],
    ["the server says there is none", (files: ReturnType<typeof open>) => files.remove("a")],
  ])("are not kept when %s before they are in", async (_, stop) => {
    let answer = (_: Response) => {};
    fetchMock.mockReturnValue(new Promise<Response>((resolve) => (answer = resolve)));
    const files = open();
    const got = files.fetch(remote("a"));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    stop(files);
    answer(new Response("내용"));
    await got;
    expect(keptIds()).toEqual([]);
  });
});
