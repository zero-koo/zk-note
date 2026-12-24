/** Putting files into a 노트, and looking at the 첨부 they become. */

import { expect, type Page } from "@playwright/test";
import { ask, body, noteId, saveElsewhere, untilWritable } from "./notes";

interface FileToPut {
  name: string;
  type: string;
  content?: string;
  bytes?: number;
  body?: Buffer<ArrayBuffer>;
}

/** Puts files into the open 노트 as another device would: this browser has never had them. */
export async function attachElsewhere(page: Page, files: FileToPut[]): Promise<void> {
  const blocks: object[] = [];
  for (const { name, type, content, body } of files) {
    const bytes = body ?? (content === undefined ? await picture(page) : Buffer.from(content));
    blocks.push({ type: "attachment", attrs: { attachmentId: await store(page, { name, type, body: bytes }) } });
  }
  await saveElsewhere(page, noteId(page), { type: "doc", content: [...blocks, { type: "paragraph" }] });
  await expect(body(page).locator("[data-attachment-id] img, .attachment-card")).toHaveCount(files.length);
}

/** Uploads a file past the app and makes it an 첨부 of a 노트, the open one unless another is given. */
export async function store(
  page: Page,
  { name, type, body }: { name: string; type: string; body: Buffer<ArrayBuffer> },
  into = noteId(page),
): Promise<string> {
  const url = (await ask(page, "mutation", "attachments:generateUploadUrl", {})) as string;
  const sent = await fetch(url, { method: "POST", headers: { "Content-Type": type }, body });
  const { storageId } = (await sent.json()) as { storageId: string };
  const about = { fileName: name, mimeType: type, size: body.length };
  return (await ask(page, "mutation", "attachments:create", { noteId: into, storageId, ...about })) as string;
}

export const picture = async (page: Page, { width, height } = { width: 40, height: 30 }, type = "image/png") =>
  Buffer.from(
    await page.evaluate(
      ({ width, height, type }) => {
        const canvas = Object.assign(document.createElement("canvas"), { width, height });
        const paint = canvas.getContext("2d")!;
        paint.fillStyle = "#7aa2d6";
        paint.fillRect(0, 0, width, height);
        return canvas.toDataURL(type).split(",")[1];
      },
      { width, height, type },
    ),
    "base64",
  );

/** Pastes a file at the end of the 노트. Without `content`, `bytes` or `body` it is a picture 40 wide. */
export async function pasteFile(page: Page, { body: given, ...file }: FileToPut): Promise<void> {
  await untilWritable(page);
  await body(page).locator("p").last().click();
  const put = { ...file, base64: given?.toString("base64") };
  await body(page).evaluate(async (root, { name, type, content, bytes, base64 }) => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 40, height: 30 });
    canvas.getContext("2d")!.fillRect(0, 0, 20, 30);
    const picture = () => new Promise<Blob>((done) => canvas.toBlob((b) => done(b!)));
    const given = base64 === undefined ? undefined : Uint8Array.from(atob(base64), (byte) => byte.charCodeAt(0));
    const blob = given ?? content ?? (bytes === undefined ? await picture() : new Uint8Array(bytes));
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([blob], name, { type }));
    root.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  }, put);
}

/** Uploads from `page` wait until the returned function is called. */
export async function holdUploads(page: Page): Promise<() => void> {
  let letUp = () => {};
  const held = new Promise<void>((resolve) => (letUp = resolve));
  await page.route("**/api/storage/upload**", (route) => held.then(() => route.continue()));
  return letUp;
}

export const card = (page: Page, name: string | RegExp) => page.getByRole("button", { name });
export const shown = (page: Page, name: string) => page.getByAltText(name).or(card(page, name));

/** The width the image really has, 0 when it could not be drawn. */
export const drawnWidth = (page: Page, name: string) =>
  page.getByAltText(name).evaluate((img: HTMLImageElement) =>
    img.decode().then(
      () => img.naturalWidth,
      () => 0,
    ),
  );

/** The local ids of the 첨부 whose file this browser has yet to upload. */
export const filesToUpload = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const request = indexedDB.open("zk-note-uploads");
        // Opened before the app did, it would be made here without its store.
        request.onupgradeneeded = () => request.transaction!.abort();
        request.onerror = () => resolve([]);
        request.onsuccess = () => {
          const keys = request.result.transaction("files").objectStore("files").getAllKeys();
          keys.onerror = () => reject(keys.error);
          keys.onsuccess = () => {
            request.result.close();
            resolve((keys.result as [string, string][]).map(([, id]) => id));
          };
        };
      }),
  );

export const untilUploaded = (page: Page) => expect.poll(() => filesToUpload(page)).toEqual([]);
