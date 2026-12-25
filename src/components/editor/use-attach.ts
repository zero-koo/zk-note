/**
 * Puts a file into a 노트 as an 첨부. It is kept on this device and uploaded
 * from there, like any edit (ADR-0026), so it needs no server. One too large
 * to keep, or that this device has no room for, goes straight to the server.
 */

import { useMutation } from "convex/react";
import { useCallback, useRef } from "react";
import { type AttachingFile, startAttaching } from "~/lib/attaching.ts";
import { useConnection } from "~/lib/connection.tsx";
import { measureImage } from "~/lib/image-size.ts";
import { mimeTypeOf, uploadFile } from "~/lib/upload-file.ts";
import { api } from "../../../convex/_generated/api.js";
import type { Id } from "../../../convex/_generated/dataModel.js";
import { useDrafts } from "../drafts/drafts-context.ts";
import { whenNamed } from "../drafts/new-ids.ts";
import { NotAttachedError } from "./attach-failure.ts";

/** The largest file kept on this device to be uploaded (ADR-0026). */
const UNSENT_FILE_MAX_BYTES = 20 * 1024 * 1024;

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
        if (!isServerThere.current) {
          throw new NotAttachedError("notKept", { cause: error });
        }
      }
    } else if (!isServerThere.current) {
      throw new NotAttachedError("tooLarge");
    }
    // One made just now is a moment ahead of the server, which may never make it.
    const named = whenNamed(outbox, noteId);
    const stop = new AbortController();
    named.catch(() => stop.abort());
    const upload = async () => await uploadFile(await generateUploadUrl(), file, stop.signal);
    const [realId, storageId] = await Promise.all([named, upload()]);
    const about = { fileName: file.name, mimeType: mimeTypeOf(file), size: file.size, imageSize };
    return await createAttachment({ noteId: realId, storageId, ...about });
  };
  const latest = useRef(attach);
  latest.current = attach;
  return useCallback((file) => startAttaching(userId, file, (kept) => latest.current(kept)), [userId]);
}
