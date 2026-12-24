// convex/fileRoutes.ts
//
// `/files/<ticket>`: where the bytes of an 첨부 go to and from an agent
// (ADR-0041). The ticket says who and what (`fileTickets.ts`).
//
// Every address that does not work answers 404 alike, whether it never was,
// has expired, or names a file of another's. What is served was uploaded by
// anyone's hand and comes from the site that signs the 사용자 in, so a browser
// is told to save it, never to show it.

import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { FILE_MAX_BYTES } from "./fileTickets";
import { sha256 } from "./tokenHash";

export const FILES_PATH = "/files/";

const answer = (status: number, body: Record<string, unknown>): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

const notFound = () => answer(404, { error: "Not found. The address may have expired: ask for a new one." });
const tooLarge = () => answer(413, { error: `The file is larger than ${FILE_MAX_BYTES} bytes.` });

/** What follows `/files/` in an address. */
const partsOf = (request: Request): string[] => new URL(request.url).pathname.slice(FILES_PATH.length).split("/");

export const readFile = httpAction(async (ctx, request) => {
  const [ticket, file, ...rest] = partsOf(request);
  if (!ticket || !file || rest.length > 0) return notFound();
  const found = await ctx.runQuery(internal.fileTickets.fileToRead, { hash: await sha256(ticket), now: Date.now(), file });
  const blob = found && (await ctx.storage.get(found.storageId));
  if (!found || !blob) return notFound();
  if (blob.size > FILE_MAX_BYTES) return tooLarge();
  return new Response(blob, {
    headers: {
      "Content-Type": found.mimeType || "application/octet-stream",
      "Content-Disposition": `attachment; filename*=UTF-8''${encoded(found.fileName)}`,
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
});

/** A file name for a header (RFC 8187). Half a character, which cannot be encoded, becomes `\uFFFD`. */
const encoded = (name: string) =>
  encodeURIComponent(name.replace(/[\uD800-\uDFFF]/gu, "\uFFFD")).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

export const takeFile = httpAction(async (ctx, request) => {
  const [ticket, ...rest] = partsOf(request);
  if (!ticket || rest.length > 0) return notFound();
  const hash = await sha256(ticket);
  const upload = await ctx.runQuery(internal.fileTickets.uploadOf, { hash, now: Date.now() });
  if (upload === null) return notFound();
  // The answer to the first may have been lost.
  if (upload.attachmentId !== null) return answer(200, { file: upload.attachmentId, alreadyApplied: true });
  if (Number(request.headers.get("Content-Length") ?? 0) > FILE_MAX_BYTES) return tooLarge();
  const bytes = await bodyUpTo(request, FILE_MAX_BYTES, upload.mimeType);
  if (bytes === null) return tooLarge();
  if (bytes.size === 0) return answer(400, { error: "The request has no body: send the file's bytes as they are." });
  const storageId = await ctx.storage.store(bytes);
  const made = await ctx.runMutation(internal.fileTickets.finishUpload, {
    hash,
    now: Date.now(),
    storageId,
    size: bytes.size,
  });
  return made === null ? notFound() : answer(200, { file: made.attachmentId, alreadyApplied: false });
});

/** The body of `request`, as a file of `type`, or `null` once it is more than `max` bytes: its length is only what the sender says. */
async function bodyUpTo(request: Request, max: number, type: string): Promise<Blob | null> {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  for (let read = await reader?.read(); read && !read.done; read = await reader?.read()) {
    size += read.value.length;
    if (size > max) {
      await reader?.cancel();
      return null;
    }
    chunks.push(read.value);
  }
  return new Blob(chunks, { type });
}
