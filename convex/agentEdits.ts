// convex/agentEdits.ts
//
// How an agent's change to a 노트's body is saved, and taken back (ADR-0030).
// It is saved as the app saves one, `saveOver` in notes.ts, so the version
// rises and everything derived from the body follows. The body it replaced
// is kept for `AGENT_EDIT_RETENTION_MS` in `agentEdits`.
//
// A change names the version it was made on: the one the agent read, or for
// 태그, which hang on no line, the one there is. On any other version it is
// refused, except for the very change that ended that version: a request
// sent again is answered as it was the first time.

import type { Doc, Id } from "./_generated/dataModel.js";
import { type DocNode, parseDoc } from "./noteDoc.ts";
import { bodyOf, renamed, saveConflictCopy, saveOver } from "./notes.ts";
import type { AgentMutationCtx, Reader } from "./owner.ts";
import { sha256 } from "./tokenHash.ts";

/** No longer than the 첨부 a replaced body showed are kept (ADR-0019). */
export const AGENT_EDIT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

const RECENT_EDITS = 5;

/**
 * The latest changes agents made to a 노트, newest first, and the first of
 * those made since the 소유자 last saved it, which undoes them all.
 */
export async function recentEdits(ctx: Reader, note: Doc<"notes">, version: number): Promise<Doc<"agentEdits">[]> {
  const recent = await ctx.db
    .query("agentEdits")
    .withIndex("by_note_and_version", (q) => q.eq("noteId", note._id))
    .order("desc")
    .take(RECENT_EDITS);
  const [latest] = recent;
  const oldest = recent.at(-1);
  if (latest?.version !== version || oldest === undefined || oldest.version <= latest.runBaseVersion + 1) {
    return recent;
  }
  const first = await editMaking(ctx, note, latest.runBaseVersion + 1);
  return first === null ? recent : [...recent, first];
}

/** The agent's change that made `version` of a 노트, if one did and it is still kept. */
async function editMaking(ctx: Reader, note: Doc<"notes">, version: number): Promise<Doc<"agentEdits"> | null> {
  return await ctx.db
    .query("agentEdits")
    .withIndex("by_note_and_version", (q) => q.eq("noteId", note._id).eq("version", version))
    .unique();
}

/** The agent's change that left `body` as it is, but for the 태그 renamed since: that is no edit of the 노트 (ADR-0038). */
async function lastEdit(ctx: Reader, note: Doc<"notes">, { version, retags = [] }: Doc<"noteBodies">) {
  let edited = version;
  for (const retag of [...retags].reverse()) {
    if (retag.version === edited) {
      edited -= 1;
    }
  }
  return await editMaking(ctx, note, edited);
}

/** What an agent asks for, whole. */
type Request =
  | { append: unknown }
  | { prepend: unknown }
  | { edit: unknown }
  | { intoTable: unknown }
  | { addRows: unknown }
  | { tags: unknown }
  | { file: unknown }
  | { undo: number };

/** A change an agent asks for, and the version it is made on. */
interface Asked {
  version: number;
  request: Request;
}

const hashOf = (request: Request) => sha256(JSON.stringify(request));

/** Whether it was this very request that made `version` of a 노트. */
export async function hasMade(ctx: Reader, note: Doc<"notes">, version: number, request: Request): Promise<boolean> {
  return (await editMaking(ctx, note, version))?.requestHash === (await hashOf(request));
}

interface Applied {
  version: number;
  alreadyApplied: boolean;
}

/** Save what `change` makes of the body the agent read. */
export async function editAsAgent(
  ctx: AgentMutationCtx,
  note: Doc<"notes">,
  { version, request }: Asked,
  change: (doc: DocNode) => Promise<DocNode>,
): Promise<Applied> {
  const body = await bodyOf(ctx, note._id);
  if (version !== body.version) {
    if (await hasMade(ctx, note, version + 1, request)) {
      return { version: version + 1, alreadyApplied: true };
    }
    throw new Error(
      `The note is at version ${body.version}, not ${version}: it changed after you read it. Nothing was changed. Call read_note again.`,
    );
  }
  const doc = JSON.stringify(await change(parseDoc(body.doc)));
  const last = await lastEdit(ctx, note, body);
  const saved = await saveOver(ctx, note, {
    baseVersion: version,
    doc,
    saveKey: `agent-${note._id}-${version}`,
    by: { kind: "agent", name: ctx.author },
  });
  if (saved.status !== "saved") {
    throw new Error("The note changed while it was being saved");
  }
  await ctx.db.insert("agentEdits", {
    userId: ctx.owner._id,
    noteId: note._id,
    version: saved.version,
    runBaseVersion: last?.runBaseVersion ?? version,
    doc: body.doc,
    author: ctx.author,
    requestHash: await hashOf(request),
    ...("undo" in request ? { undoes: request.undo } : {}),
  });
  return { version: saved.version, alreadyApplied: false };
}

/**
 * Put back the body from before the agent's change that made version `edit`.
 * When only agents have changed the 노트 since, their later changes go with
 * it. Once the 소유자 has, theirs stays and the old body goes into a 충돌 사본.
 */
export async function undoEdit(
  ctx: AgentMutationCtx,
  note: Doc<"notes">,
  { version, edit }: { version: number; edit: number },
): Promise<({ restored: true } & Applied) | { restored: false; copy: Id<"notes"> }> {
  const undone = await editMaking(ctx, note, edit);
  if (undone === null) {
    throw new Error(`No agent's edit kept made version ${edit} of this note. read_note lists the latest ones.`);
  }
  const body = await bodyOf(ctx, note._id);
  const latest = await lastEdit(ctx, note, body);
  const isOwnersSince = latest === null || latest.runBaseVersion >= edit;
  const retagsSince = (body.retags ?? []).filter(({ made }) => made > edit);
  const before = renamed(undone.doc, retagsSince);
  if (version === body.version && isOwnersSince) {
    const { title, folderId, projectId } = note;
    const saveKey = `agent-undo-${undone._id}`;
    const doc = JSON.stringify(before);
    return { restored: false, copy: await saveConflictCopy(ctx, { title, folderId, projectId, doc, saveKey }) };
  }
  const applied = await editAsAgent(ctx, note, { version, request: { undo: edit } }, async () => before);
  return { restored: true, ...applied };
}
