/**
 * The contents of the 첨부 the 사용자 has seen, kept on this device by the
 * 첨부's id (ADR-0026). An image is kept as it is shown, any other file as it
 * is opened. What an id stands for never changes, so a kept file is never
 * asked for again.
 *
 * Files belong to one session of one 사용자, like the query results in
 * `device-cache.ts`, but outlive a new version of `convex/`: a file has no
 * shape to go out of date. None is read before it is shown.
 *
 * Nothing here rejects. A file that cannot be had or kept is `undefined`, and
 * the 첨부 is shown from its URL as if there were no device.
 */

import { createContext, useContext } from "react";
import type { FileEntry, FileStorage } from "./attachment-files-storage";

const FILES_MAX_BYTES = 500 * 1024 * 1024;
const FILE_MAX_BYTES = 50 * 1024 * 1024;

/** A download that brings nothing for this long is given up, so the next one is not kept waiting on it. */
export const STALL_MS = 10_000;
/** Reading takes milliseconds. A database that does not answer must not keep an image from being shown. */
export const READ_MS = 2_000;

/** An 첨부 as `attachments.get` answers it. */
export interface RemoteFile {
  _id: string;
  url: string;
  size: number;
}

export interface AttachmentFiles {
  /** The kept file. */
  read(id: string): Promise<Blob | undefined>;
  has(id: string): Promise<boolean>;
  /** The kept file, or else the server's, which is kept from then on. */
  fetch(file: RemoteFile): Promise<Blob | undefined>;
  remove(id: string): void;
  /** Nothing is kept from here on. */
  close(): void;
}

export function createAttachmentFiles(
  owner: string,
  storage: FileStorage,
  { now = Date.now }: { now?: () => number } = {},
): AttachmentFiles {
  // Two blocks may show one 첨부, and a 노트 may be opened again meanwhile.
  const downloads = new Map<string, Promise<Blob | undefined>>();
  let isClosed = false;
  storage.open(owner).catch(logFailure("다른 사용자의 첨부를 지우지"));

  const read = (id: string) => storage.read(owner, id, now()).catch(() => undefined);

  const download = async ({ _id: id, url, size }: RemoteFile): Promise<Blob | undefined> => {
    if (size > FILE_MAX_BYTES) return undefined;
    let blob: Blob;
    try {
      blob = await get(url);
    } catch {
      return undefined;
    }
    // `size` is what the uploading client said.
    if (!isClosed && blob.size <= FILE_MAX_BYTES) {
      const entry = { owner, id, bytes: blob.size, usedAt: now() };
      storage
        .put(entry, blob, (others) => leastUsed(others, FILES_MAX_BYTES - blob.size))
        .catch(logFailure("첨부를 저장하지"));
    }
    return blob;
  };

  return {
    read,
    has: (id) => storage.has(owner, id).catch(() => false),
    fetch(file) {
      let blob = downloads.get(file._id);
      if (!blob) {
        blob = Promise.race([read(file._id), after(READ_MS)]).then((kept) => kept ?? download(file));
        downloads.set(file._id, blob);
        void blob.then(() => downloads.delete(file._id));
      }
      return blob;
    },
    remove(id) {
      storage.remove(owner, id).catch(logFailure("없어진 첨부를 지우지"));
    },
    close() {
      isClosed = true;
    },
  };
}

/** Which of `entries` to drop, the longest unseen first, for the rest to fit in `room`. */
function leastUsed(entries: FileEntry[], room: number): string[] {
  let total = entries.reduce((sum, { bytes }) => sum + bytes, 0);
  const dropped: string[] = [];
  for (const { id, bytes } of [...entries].sort((a, b) => a.usedAt - b.usedAt)) {
    if (total <= room) break;
    total -= bytes;
    dropped.push(id);
  }
  return dropped;
}

const after = (ms: number) => new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), ms));

/** Rejects when the file cannot be had, or stops coming. */
async function get(url: string): Promise<Blob> {
  const stalled = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = () => {
    clearTimeout(timer);
    timer = setTimeout(() => stalled.abort(), STALL_MS);
  };
  try {
    wait();
    // Kept here instead of in the browser's own cache, which logout cannot empty.
    const answer = await fetch(url, { cache: "no-store", signal: stalled.signal });
    if (!answer.ok || answer.body === null) throw new Error(`file ${answer.status}`);
    const parts: BlobPart[] = [];
    const reader = answer.body.getReader();
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      wait();
      parts.push(part.value);
    }
    return new Blob(parts, { type: answer.headers.get("Content-Type") ?? "" });
  } finally {
    clearTimeout(timer);
  }
}

const logFailure = (what: string) => (error: unknown) => console.error(`이 기기에서 ${what} 못했습니다:`, error);

/** For a session this device cannot tell whose it is: 첨부 are shown from their URLs. */
export const KEEPS_NOTHING: AttachmentFiles = {
  read: async () => undefined,
  has: async () => false,
  fetch: async () => undefined,
  remove() {},
  close() {},
};

export const AttachmentFilesContext = createContext(KEEPS_NOTHING);

export const useAttachmentFiles = (): AttachmentFiles => useContext(AttachmentFilesContext);
