import type { Id } from "../../convex/_generated/dataModel.js";

/** The server takes two minutes at most. One that hangs must not keep the next waiting. */
const UPLOAD_MS = 150_000;

/** What a file of no known type is sent as. */
export const mimeTypeOf = (file: Blob): string => file.type || "application/octet-stream";

/** The file did not get through. Nothing says it will not the next time. */
export class UnreachedError extends Error {}

/** Sends `file` to `url`, one `attachments.generateUploadUrl` gave, until `stop` aborts. */
export async function uploadFile(url: string, file: Blob, stop?: AbortSignal): Promise<Id<"_storage">> {
  // By hand: WebKit before 17.4 has no `AbortSignal.any`.
  const ended = new AbortController();
  for (const signal of [stop, AbortSignal.timeout(UPLOAD_MS)]) {
    if (signal?.aborted) {
      ended.abort();
    }
    signal?.addEventListener("abort", () => ended.abort());
  }
  const sent = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": mimeTypeOf(file) },
    body: file,
    signal: ended.signal,
  }).catch((cause: unknown) => {
    throw new UnreachedError("upload", { cause });
  });
  if (!sent.ok) {
    throw new Error(`upload ${sent.status}`);
  }
  const { storageId } = (await sent.json()) as { storageId?: unknown };
  if (typeof storageId !== "string") {
    throw new Error("upload answered no storageId");
  }
  return storageId as Id<"_storage">;
}
