/**
 * Puts a file into a 노트 as an 첨부. It is kept on this device and uploaded
 * from there, like any edit (ADR-0026), so it needs no server. One too large
 * to keep, or that this device has no room for, goes straight to the server.
 */

import { useCallback, useRef } from "react";
import { useMutation } from "convex/react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { startAttaching, type AttachingFile } from "~/lib/attaching";
import { useConnection } from "~/lib/connection";
import { measureImage } from "~/lib/image-size";
import { mimeTypeOf, uploadFile } from "~/lib/upload-file";
import { useDrafts } from "../drafts/DraftsProvider";
import { whenNamed } from "../drafts/new-ids";

/** The largest file kept on this device to be uploaded (ADR-0026). */
const UNSENT_FILE_MAX_BYTES = 20 * 1024 * 1024;

const WHY = {
  tooLarge: "20MB 를 넘는 파일은 연결돼 있을 때만 넣을 수 있습니다. 연결된 뒤 다시 넣어 주세요.",
  notKept: "이 기기에 저장하지 못해 연결 없이 넣을 수 없습니다. 연결된 뒤 다시 넣어 주세요.",
  inTrash: "노트가 휴지통에 있습니다. 되살린 뒤 다시 넣어 주세요.",
  noteGone: "노트가 완전히 지워졌습니다.",
};
/** The file cannot go in, for a reason of this app's own. */
export class NotAttachedError extends Error {
  constructor(readonly why: keyof typeof WHY) {
    super(why);
  }
}

/** Why `file` is not in the 노트, for the 사용자. */
export const attachFailure = (file: File, error: unknown): string =>
  error instanceof NotAttachedError
    ? `${file.name} 을(를) 넣지 못했습니다. ${WHY[error.why]}`
    : `${file.name} 을(를) 올리지 못했습니다. 연결을 확인한 뒤 다시 넣어 주세요.`;

/** Returns what makes a file an 첨부 of the 노트. */
export function useAttach(noteId: Id<"notes">): (file: File) => AttachingFile {
  const { userId, outbox } = useDrafts();
  const generateUploadUrl = useMutation(api.attachments.generateUploadUrl);
  const createAttachment = useMutation(api.attachments.create);
  const { isReachable } = useConnection();
  const isServerThere = useRef(isReachable);
  isServerThere.current = isReachable;

  const attach = async (file: File): Promise<Id<"attachments">> => {
    const imageSize = await measureImage(file);
    if (file.size <= UNSENT_FILE_MAX_BYTES) {
      try {
        return await outbox.makeAttachment(noteId, file, imageSize);
      } catch (error) {
        console.error("첨부를 이 기기에 저장하지 못했습니다:", error);
        if (!isServerThere.current) throw new NotAttachedError("notKept");
      }
    } else if (!isServerThere.current) throw new NotAttachedError("tooLarge");
    const storageId = await uploadFile(await generateUploadUrl(), file);
    const about = { fileName: file.name, mimeType: mimeTypeOf(file), size: file.size, imageSize };
    // One made just now is a moment ahead of the server.
    return await createAttachment({ noteId: await whenNamed(outbox, noteId), storageId, ...about });
  };
  const latest = useRef(attach);
  latest.current = attach;
  return useCallback((file) => startAttaching(userId, file, (file) => latest.current(file)), [userId]);
}
