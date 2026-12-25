/**
 * The contents of the 첨부 the 사용자 has seen, kept on this device by the
 * 첨부's id (ADR-0026). An image is kept as it is shown, any other file as it
 * is opened, and one uploaded from here as it lands. What an id stands for never changes, so a kept file is never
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
import type { ImageSize } from "../../convex/imageSize.ts";
import type { FileEntry, FileStorage } from "./attachment-files-storage.ts";
import { isLocalId } from "./drafts/names.ts";
import { noop } from "./noop.ts";

const FILES_MAX_BYTES = 500 * 1024 * 1024;
const FILE_MAX_BYTES = 50 * 1024 * 1024;

/** A download that brings nothing for this long is given up, so the next one is not kept waiting on it. */
export const STALL_MS = 10_000;
/** Reading takes milliseconds. A database that does not answer must not keep an image from being shown. */
export const READ_MS = 2000;

/** In place of the URL of a file the server does not have yet. It is on this device. */
export const NO_URL = "";

/** An 첨부 as `attachments.get` answers it. */
export interface RemoteFile {
  _id: string;
  /** `NO_URL` until the server has the file. */
  url: string;
  size: number;
  /** Of an image, once a browser has drawn it. */
  imageSize?: ImageSize;
}

export interface AttachmentFiles {
  /** The kept file. */
  read: (id: string) => Promise<Blob | undefined>;
  has: (id: string) => Promise<boolean>;
  /** The kept file, or else the server's, which is kept from then on. */
  fetch: (file: RemoteFile) => Promise<Blob | undefined>;
  /** Keeps a file this device has already. */
  keep: (id: string, blob: Blob) => void;
  remove: (id: string) => void;
  /** `bytes` of the room are the files' not uploaded yet, which are kept elsewhere and never dropped for these. */
  leaveRoom: (bytes: number) => void;
  /** Nothing is kept from here on. */
  close: () => void;
}

export function createAttachmentFiles(
  owner: string,
  storage: FileStorage,
  { now = Date.now }: { now?: () => number } = {},
): AttachmentFiles {
  // Two blocks may show one 첨부, and a 노트 may be opened again meanwhile.
  const downloads = new Map<string, Promise<Blob | undefined>>();
  let isClosed = false;
  let room = FILES_MAX_BYTES;
  storage.open(owner).catch(logFailure("다른 사용자의 첨부를 지우지"));

  const read = (id: string) => storage.read(owner, id, now()).catch(() => undefined);

  const download = async ({ _id: id, url, size }: RemoteFile): Promise<Blob | undefined> => {
    if (url === NO_URL || size > FILE_MAX_BYTES) {
      return undefined;
    }
    let blob: Blob;
    try {
      blob = await get(url);
    } catch {
      return undefined;
    }
    keep(id, blob);
    return blob;
  };
  const keep = (id: string, blob: Blob) => {
    // What the uploading client said its size is may be wrong.
    if (isClosed || blob.size > FILE_MAX_BYTES) {
      return;
    }
    const entry = { owner, id, bytes: blob.size, usedAt: now() };
    storage.put(entry, blob, (others) => leastUsed(others, room - blob.size)).catch(logFailure("첨부를 저장하지"));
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
    keep,
    leaveRoom(bytes) {
      if (isClosed || room === FILES_MAX_BYTES - bytes) {
        return;
      }
      room = FILES_MAX_BYTES - bytes;
      storage.trim(owner, (entries) => leastUsed(entries, room)).catch(logFailure("오래 안 본 첨부를 지우지"));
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
    if (total <= room) {
      break;
    }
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
    if (!answer.ok || answer.body === null) {
      throw new Error(`file ${answer.status}`);
    }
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
  keep: noop,
  remove: noop,
  leaveRoom: noop,
  close: noop,
};

/** `files`, and those not uploaded yet, which `unsent` finds by the local id of the 첨부. */
export function withUnsentFiles(
  files: AttachmentFiles,
  unsent: { idOf: (id: string) => string; file: (id: string) => Promise<Blob | undefined> },
): AttachmentFiles {
  const waiting = async (id: string) => (isLocalId(id) ? await unsent.file(id).catch(() => undefined) : undefined);
  return {
    ...files,
    read: async (id) => (await waiting(id)) ?? (await files.read(unsent.idOf(id))),
    has: async (id) => (await waiting(id)) !== undefined || (await files.has(unsent.idOf(id))),
    fetch: async (file) => (await waiting(file._id)) ?? (await files.fetch({ ...file, _id: unsent.idOf(file._id) })),
  };
}

export const AttachmentFilesContext = createContext(KEEPS_NOTHING);

export const useAttachmentFiles = (): AttachmentFiles => useContext(AttachmentFilesContext);
