// convex/noteFiles.ts
//
// How an agent reads and puts in the 첨부 of 노트, through the MCP route
// (ADR-0041). Each tool takes a token with the 노트 permission. No file is in
// what they say: they give an address that `fileRoutes.ts` answers, good for
// ten minutes. The route makes the secret in it and gives these only the hash.
//
// Errors never quote a 노트 or a file's name, as in `noteTools.ts`.

import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel.js";
import { editAsAgent } from "./agentEdits.ts";
import { iso } from "./agentTools.ts";
import { FILE_MAX_BYTES, grantFile, isMimeType } from "./fileGrants.ts";
import { type DocNode, parseDoc } from "./noteDoc.ts";
import { appendBlocks, docLines, insertAfter, insertProblem } from "./noteLines.ts";
import { bodyOf } from "./notes.ts";
import { givenLine, linesOf, noteAt, refusedLine } from "./noteTools.ts";
import { agentMutation, findOwned } from "./owner.ts";

const grantHash = v.string();

export const getNoteFilesArgs = { note: v.string() };

interface NoteFile extends Pick<Doc<"attachments">, "fileName" | "mimeType" | "size"> {
  line: number;
  file: Id<"attachments">;
  tooLarge: boolean;
}

/** The 첨부 a 노트 shows, by the lines `read_note` numbers. */
export const get_note_files = agentMutation({
  scope: "notes",
  args: { ...getNoteFilesArgs, grantHash },
  handler: async (ctx, args) => {
    const note = await noteAt(ctx, args.note);
    const { doc, version } = await bodyOf(ctx, note._id);
    const files: NoteFile[] = [];
    for (const [i, { kind, node }] of docLines(parseDoc(doc)).entries()) {
      const file = kind === "attachment" ? await findOwned(ctx, "attachments", String(node.attrs?.attachmentId ?? "")) : null;
      if (file === null) {
        continue;
      }
      const { _id, fileName, mimeType, size } = file;
      files.push({ line: i + 1, file: _id, fileName, mimeType, size, tooLarge: size > FILE_MAX_BYTES });
    }
    const { expiresAt } = await grantFile(ctx, args.grantHash, { kind: "read", noteId: note._id });
    return { note: note._id, version, files, expiresAt: iso(expiresAt) };
  },
});

export const uploadNoteFileArgs = { fileName: v.string(), mimeType: v.string() };

const FILE_NAME_MAX = 255;
const NOT_IN_A_NAME = /[\p{Cc}/\\]/u;
/** Characters that turn the way text runs, which make `gpj.exe` read as another name. */
const TURNS_TEXT = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/u;

export const upload_note_file = agentMutation({
  scope: "notes",
  args: { ...uploadNoteFileArgs, grantHash },
  handler: async (ctx, args) => {
    const fileName = args.fileName.trim();
    if (fileName === "" || fileName.length > FILE_NAME_MAX || NOT_IN_A_NAME.test(fileName) || TURNS_TEXT.test(fileName)) {
      throw new Error(`fileName must be a name of at most ${FILE_NAME_MAX} characters, with no / or \\ in it`);
    }
    const mimeType = args.mimeType.trim().toLowerCase();
    if (!isMimeType(mimeType)) {
      throw new Error("mimeType must be a type like image/png, with nothing after it");
    }
    const { expiresAt } = await grantFile(ctx, args.grantHash, { kind: "upload", fileName, mimeType });
    return { maxBytes: FILE_MAX_BYTES, expiresAt: iso(expiresAt) };
  },
});

export const insertNoteFileArgs = {
  note: v.string(),
  version: v.number(),
  file: v.string(),
  after: v.optional(givenLine),
};

/** Show a 첨부 in a 노트: one just uploaded, or one another body shows, which both then do (ADR-0019). */
export const insert_note_file = agentMutation({
  scope: "notes",
  args: insertNoteFileArgs,
  handler: async (ctx, { note: id, version, file: fileId, after }) => {
    const note = await noteAt(ctx, id);
    const request = { file: { file: fileId, after } };
    return await editAsAgent(ctx, note, { version, request }, async (doc) => {
      const file = await findOwned(ctx, "attachments", fileId);
      if (file === null) {
        throw new Error("File not found. Give the `file` that sending it answered with. Nothing was changed.");
      }
      const block: DocNode = { type: "attachment", attrs: { attachmentId: file._id } };
      if (after === undefined) {
        return appendBlocks(doc, [{ blocks: [block] }]);
      }
      const { named } = await linesOf(ctx, doc);
      const line = await named(after);
      const problem = insertProblem(line);
      if (problem !== null) {
        throw refusedLine(after, problem);
      }
      return insertAfter(doc, line, block);
    });
  },
});
