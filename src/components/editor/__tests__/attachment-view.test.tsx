/** An 첨부 as shown with and without the server, over what this device kept (ADR-0026). */

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNodeViewProps } from "@tiptap/react";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import { type AttachmentFiles, AttachmentFilesContext, createAttachmentFiles } from "~/lib/attachment-files.ts";
import { getPlatform, PlatformProvider } from "~/lib/platform/index.tsx";
import type { PlatformAdapter } from "~/lib/platform/types.ts";
import { memoryFileStorage } from "~/test-cache-storage.ts";
import { AttachmentView } from "../AttachmentView.tsx";

const now = { isOffline: false, answer: null as unknown, isFromDevice: false };
vi.mock("~/lib/connection", () => ({
  useConnection: () => ({ isConfirmed: true, isReachable: !now.isOffline, isOffline: now.isOffline }),
  useOutboxLock: () => ({}),
}));
const record = vi.fn(async (_size: unknown) => null);
vi.mock("convex/react", () => ({ useMutation: () => record }));
vi.mock("../../drafts/new-ids", () => ({ useNewIds: () => ({ keyOf: (id: string) => id }) }));
vi.mock("~/lib/query-cache", () => ({
  useQueryResult: () => ({ value: now.answer, isFromDevice: now.isFromDevice }),
}));

const IMAGE = { _id: "img1", fileName: "사진.png", mimeType: "image/png", size: 4, url: "https://files.example/img" };
const PDF = { _id: "pdf1", fileName: "회의록.pdf", mimeType: "application/pdf", size: 4, url: "https://files.example/pdf" };
const PNG = { headers: { "Content-Type": "image/png" } };
const fetchMock = vi.fn();
let files: AttachmentFiles;
let storage: ReturnType<typeof memoryFileStorage>;
let openExternal: MockInstance<PlatformAdapter["openExternal"]>;
let saveFile: MockInstance<PlatformAdapter["saveFile"]>;
/** Object URLs not given back yet. */
let urls: Set<string>;

beforeEach(async () => {
  Object.assign(now, { isOffline: false, answer: null, isFromDevice: false });
  storage = memoryFileStorage();
  files = createAttachmentFiles("alice", storage);
  record.mockClear();
  fetchMock.mockReset().mockImplementation(async () => new Response("내용", PNG));
  vi.stubGlobal("fetch", fetchMock);
  urls = new Set();
  let made = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
    made += 1;
    const url = `blob:${made}`;
    urls.add(url);
    return url;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => void urls.delete(url));
  const platform = await getPlatform();
  openExternal = vi.spyOn(platform, "openExternal").mockResolvedValue();
  saveFile = vi.spyOn(platform, "saveFile").mockResolvedValue();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const editor = { storage: { attachment: { names: new Map() } }, emit: () => {} };
async function show(answer: unknown, state: Partial<typeof now> = {}) {
  const id = (answer as { _id: string } | null)?._id ?? "gone1";
  const ui = () => (
    <PlatformProvider>
      <AttachmentFilesContext value={files}>
        <AttachmentView
          {...({ editor, node: { attrs: { attachmentId: id }, nodeSize: 1 } } as unknown as ReactNodeViewProps)}
        />
      </AttachmentFilesContext>
    </PlatformProvider>
  );
  Object.assign(now, { answer }, state);
  const view = render(ui());
  await act(async () => {});
  return {
    ...view,
    async become(next: Partial<typeof now>) {
      Object.assign(now, next);
      view.rerender(ui());
      await act(async () => {});
    },
  };
}
const image = () => screen.findByAltText<HTMLImageElement>("사진.png");
const card = () => screen.getByRole("button", { name: /회의록|사진/u }) as HTMLButtonElement;

describe("an image", () => {
  it("is kept as it is shown, and shown from this device without the server", async () => {
    const first = await show(IMAGE);
    expect((await image()).src).toMatch(/^blob:/u);
    await vi.waitFor(() => expect(storage.files).toHaveLength(1));
    first.unmount();
    expect(urls.size).toBe(0);

    fetchMock.mockRejectedValue(new TypeError("offline"));
    await show(IMAGE, { isOffline: true, isFromDevice: true });
    expect((await image()).src).toMatch(/^blob:/u);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("is shown from its URL when its content cannot be read from here, and stays when the connection goes", async () => {
    fetchMock.mockRejectedValue(new TypeError("CORS"));
    const { become } = await show(IMAGE);
    expect((await image()).src).toBe(IMAGE.url);
    await become({ isOffline: true });
    expect((await image()).src).toBe(IMAGE.url);
  });

  it.each([
    ["when opened without it", async () => show(IMAGE, { isOffline: true, isFromDevice: true })],
    [
      "when the server goes out of reach as it opens",
      async () => {
        const view = await show(IMAGE, { isFromDevice: true });
        fireEvent.error(await image());
        await view.become({ isOffline: true });
        return view;
      },
    ],
    [
      "when its download has stalled",
      async () => {
        fetchMock.mockReturnValue(new Promise(() => {}));
        const view = await show(IMAGE);
        await view.become({ isOffline: true });
        return view;
      },
    ],
  ])("not kept says so without the server %s", async (_, open) => {
    fetchMock.mockRejectedValue(new TypeError("offline"));
    await open();
    expect(screen.queryByAltText("사진.png")).toBeNull();
    expect(card().textContent).toContain("연결되면 볼 수 있습니다");
  });

  it("not kept comes once connected, asked for once", async () => {
    const { become } = await show(IMAGE, { isOffline: true, isFromDevice: true });
    expect(screen.queryByAltText("사진.png")).toBeNull();
    let answer = (_: Response) => {};
    fetchMock.mockReturnValue(
      new Promise<Response>((resolve) => {
        answer = resolve;
      }),
    );
    await become({ isOffline: false, isFromDevice: false });
    // Its URL would ask for the file a second time.
    expect(screen.queryByAltText("사진.png")).toBeNull();
    answer(new Response("내용", PNG));
    expect((await image()).src).toMatch(/^blob:/u);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("whose content is gone from the disk is shown from its URL, and kept anew next time", async () => {
    await show(IMAGE);
    const shown = await image();
    vi.spyOn(Blob.prototype, "slice").mockReturnValue({
      arrayBuffer: () => Promise.reject(new DOMException("", "NotFoundError")),
    } as unknown as Blob);
    fireEvent.error(shown);
    await vi.waitFor(async () => expect((await image()).src).toBe(IMAGE.url));
    expect(storage.files).toEqual([]);
  });

  it("that can run script never gets a URL of the app's origin", async () => {
    fetchMock.mockResolvedValue(new Response("<svg/>", { headers: { "Content-Type": "image/svg+xml" } }));
    await show(IMAGE);
    expect((await image()).src).toMatch(/^data:image\/svg/u);
  });
});

describe("the size of an image", () => {
  /** jsdom loads no images. */
  const load = async (width: number, height: number) => {
    const img = await image();
    Object.defineProperties(img, { naturalWidth: { value: width }, naturalHeight: { value: height } });
    fireEvent.load(img);
    await act(async () => {});
  };

  it("is told to the server once, when it has none", async () => {
    const { become } = await show(IMAGE);
    await load(800, 600);
    expect(record.mock.calls).toEqual([[{ attachmentId: "img1", imageSize: { width: 800, height: 600 } }]]);
    await become({ isOffline: true });
    await become({ isOffline: false });
    expect(record).toHaveBeenCalledOnce();
  });

  it.each([
    ["it knows", { ...IMAGE, imageSize: { width: 800, height: 600 } }, 800],
    ["of an 첨부 it has yet to make", { ...IMAGE, _id: "local-1" }, 800],
    ["the browser does not know", IMAGE, 0],
  ])("is not told when it is one %s", async (_, answer, width) => {
    await show(answer);
    await load(width, 600);
    expect(record).not.toHaveBeenCalled();
  });

  it("drawn without the server is told once it is back", async () => {
    await show(IMAGE);
    await vi.waitFor(() => expect(storage.files).toHaveLength(1));
    cleanup();
    const { become } = await show(IMAGE, { isOffline: true, isFromDevice: true });
    await load(800, 600);
    expect(record).not.toHaveBeenCalled();
    await become({ isOffline: false, isFromDevice: false });
    expect(record).toHaveBeenCalledOnce();
  });
});

describe("another file", () => {
  it("is kept once opened, not before, and can be saved without the server", async () => {
    const { become } = await show(PDF);
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(card());
    expect(openExternal).toHaveBeenCalledWith(PDF.url);
    await vi.waitFor(() => expect(storage.files).toHaveLength(1));

    await become({ isOffline: true, isFromDevice: true });
    fireEvent.click(card());
    await vi.waitFor(() => expect(saveFile).toHaveBeenCalledOnce());
    expect(saveFile.mock.calls[0][0]).toBe("회의록.pdf");
    expect(await saveFile.mock.calls[0][1].text()).toBe("내용");
    expect(openExternal).toHaveBeenCalledOnce();
  });

  it("never opened says so without the server", async () => {
    await show(PDF, { isOffline: true, isFromDevice: true });
    expect(card().disabled).toBe(true);
    expect(card().textContent).toContain("연결되면 볼 수 있습니다");
  });
});

it("is deleted from this device once the server says there is none, not before", async () => {
  await files.fetch({ ...IMAGE, _id: "gone1" });
  await vi.waitFor(() => expect(storage.files).toHaveLength(1));
  const { become } = await show(null, { isFromDevice: true });
  expect(storage.files).toHaveLength(1);
  await become({ isFromDevice: false });
  expect(storage.files).toEqual([]);
});
