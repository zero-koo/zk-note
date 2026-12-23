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
import { indexedDbFileStorage, type FileEntry, type FileStorage } from "./attachment-files-storage";

export const FILES_MAX_BYTES = 500 * 1024 * 1024;
export const FILE_MAX_BYTES = 50 * 1024 * 1024;

/** An 첨부 as `attachments.get` answers it. */
export interface RemoteFile {
  _id: string;
  url: string;
  size: number;
}

export interface AttachmentFiles {
  readonly owner: string;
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
  { maxBytes = FILES_MAX_BYTES, now = Date.now }: { maxBytes?: number; now?: () => number } = {},
): AttachmentFiles {
  // Two blocks may show one 첨부, and a 노트 may be opened again meanwhile.
  const downloads = new Map<string, Promise<Blob | undefined>>();
  let isClosed = false;
  storage.open(owner).catch(logFailure);

  const read = (id: string) => storage.read(owner, id, now()).catch(() => undefined);

  const download = async ({ _id: id, url, size }: RemoteFile): Promise<Blob | undefined> => {
    if (size > FILE_MAX_BYTES) return undefined;
    let blob: Blob;
    try {
      // Kept here instead of in the browser's own cache, which logout cannot empty.
      const answer = await fetch(url, { cache: "no-store" });
      if (!answer.ok) return undefined;
      blob = await answer.blob();
    } catch {
      return undefined;
    }
    // `size` is what the uploading client said.
    if (!isClosed && downloads.has(id) && blob.size <= FILE_MAX_BYTES) {
      const entry = { owner, id, bytes: blob.size, usedAt: now() };
      storage.put(entry, blob, (others) => leastUsed(others, maxBytes - blob.size)).catch(logFailure);
    }
    return blob;
  };

  return {
    owner,
    read,
    has: (id) => storage.has(owner, id).catch(() => false),
    fetch(file) {
      let blob = downloads.get(file._id);
      if (!blob) {
        blob = read(file._id).then((kept) => kept ?? download(file));
        downloads.set(file._id, blob);
        void blob.then(() => downloads.delete(file._id));
      }
      return blob;
    },
    remove(id) {
      downloads.delete(id);
      storage.remove(owner, id).catch(logFailure);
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

function logFailure(error: unknown): void {
  console.error("첨부를 이 기기에 저장하지 못했습니다:", error);
}

const storage = indexedDbFileStorage();
let current: AttachmentFiles | null = null;

/** The files of `session`, one per page however often they are asked for. */
export function openAttachmentFiles(session: string): AttachmentFiles {
  if (current?.owner === session) return current;
  current?.close();
  return (current = createAttachmentFiles(session, storage));
}

/** Delete every file, whoever's it is, and keep no more from this page. Never rejects. */
export async function wipeAttachmentFiles(): Promise<void> {
  current?.close();
  await storage.clear().catch((error: unknown) => console.error("이 기기에 남은 첨부를 지우지 못했습니다:", error));
}

/** Null keeps nothing: 첨부 are shown from their URLs. */
export const AttachmentFilesContext = createContext<AttachmentFiles | null>(null);

export const useAttachmentFiles = (): AttachmentFiles | null => useContext(AttachmentFilesContext);
