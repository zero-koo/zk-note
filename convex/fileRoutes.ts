// convex/fileRoutes.ts
//
// `/files/<secret>`: where the bytes of an 첨부 go to and from an agent
// (ADR-0041). The grant kept for the secret says who and what (`fileGrants.ts`).
//
// Every address that does not work answers 404 alike, whether it never was,
// has expired, or names a file of another's. What is served was uploaded by
// anyone's hand and comes from the site that signs the 사용자 in, so a browser
// is told to save it, never to show it.

import { internal } from "./_generated/api.js";
import { httpAction } from "./_generated/server.js";
import { FILE_MAX_BYTES, isMimeType } from "./fileGrants.ts";
import { sha256 } from "./tokenHash.ts";

export const FILES_PATH = "/files/";

const UNKNOWN_TYPE = "application/octet-stream";

const PAGE_TYPE = /html|xml$/u;

/** A type a browser runs as a page. The app opens a file at its storage address, where nothing else says to save it. */
const isPage = (type: string) => PAGE_TYPE.test(type) && !type.startsWith("image/");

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
  const [secret, file, ...rest] = partsOf(request);
  if (!(secret && file) || rest.length > 0) {
    return notFound();
  }
  const found = await ctx.runQuery(internal.fileGrants.fileToRead, { hash: await sha256(secret), now: Date.now(), file });
  if (found === null) {
    return notFound();
  }
  if (found.size > FILE_MAX_BYTES) {
    return tooLarge();
  }
  const blob = await ctx.storage.get(found.storageId);
  if (blob === null) {
    return notFound();
  }
  return new Response(blob, {
    headers: {
      "Content-Type": isMimeType(found.mimeType) ? found.mimeType : UNKNOWN_TYPE,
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
    /['()*]/gu,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

export const takeFile = httpAction(async (ctx, request) => {
  const [secret, ...rest] = partsOf(request);
  if (!secret || rest.length > 0) {
    return notFound();
  }
  const hash = await sha256(secret);
  const upload = await ctx.runQuery(internal.fileGrants.uploadOf, { hash, now: Date.now() });
  if (upload === null) {
    return notFound();
  }
  // The answer to the first may have been lost.
  if (upload.attachmentId !== null) {
    return answer(200, { file: upload.attachmentId, alreadyApplied: true });
  }
  const bytes = await bodyUpTo(request, FILE_MAX_BYTES, isPage(upload.mimeType) ? UNKNOWN_TYPE : upload.mimeType);
  if (bytes === null) {
    return tooLarge();
  }
  if (bytes.size === 0) {
    return answer(400, { error: "The request has no body: send the file's bytes as they are." });
  }
  const storageId = await ctx.storage.store(bytes);
  const made = await ctx.runMutation(internal.fileGrants.finishUpload, {
    hash,
    now: Date.now(),
    storageId,
    size: bytes.size,
  });
  return made === null ? notFound() : answer(200, { file: made.attachmentId, alreadyApplied: made.alreadyApplied });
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
