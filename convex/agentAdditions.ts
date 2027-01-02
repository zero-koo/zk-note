// convex/agentAdditions.ts
//
// What agents put above and below a 노트's body while a device wrote on the
// body from before. Nothing of it stands on what the 소유자 wrote, so both can
// be kept in the one 노트 instead of a 충돌 사본 (ADR-0030).
//
// Such a save makes two versions: what the 소유자 wrote, then that with the
// additions around it. The second has a row in `agentEdits` like an agent's
// own change, its `mergedSince` the version the 소유자 had written on.

import type { Doc, Id } from "./_generated/dataModel.js";
import { type DocNode, parseDoc } from "./noteDoc.ts";
import { beforeEmptyLine, joinBlocks, withoutEmptyLine } from "./noteLines.ts";
import type { Reader } from "./owner.ts";

export interface Additions {
  above: DocNode[];
  below: DocNode[];
}

/** The agent's change that made `version` of a 노트, if one did and it is still kept. */
export async function editMaking(ctx: Reader, noteId: Id<"notes">, version: number): Promise<Doc<"agentEdits"> | null> {
  return await ctx.db
    .query("agentEdits")
    .withIndex("by_note_and_version", (q) => q.eq("noteId", noteId).eq("version", version))
    .unique();
}

/**
 * What agents added to the version `since` of `body`, `before` being the
 * document it had. Null when anyone else has saved since, or when they changed
 * what was there. `row` is what to keep of a save that goes between the two.
 */
export async function addedByAgents(
  ctx: Reader,
  { noteId, version, doc }: Doc<"noteBodies">,
  since: number,
): Promise<(Additions & { before: string; row: Pick<Doc<"agentEdits">, "author" | "mergedSince"> }) | null> {
  const last = await editMaking(ctx, noteId, version);
  if (last === null || last.runBaseVersion > since) {
    return null;
  }
  const first = last.version === since + 1 ? last : await editMaking(ctx, noteId, since + 1);
  const added = first && addedAround(parseDoc(first.doc), parseDoc(doc));
  // The 소유자 going on with what was merged has seen no more of the agents' changes than before.
  const mergedSince = first === last ? (last.mergedSince ?? since) : since;
  return added && { ...added, before: first.doc, row: { author: last.author, mergedSince } };
}

/**
 * The body from before the agent's change `undone`, had the 소유자 written on
 * it what they wrote on a version before that: null when what they wrote was
 * not merged with it. `last` is the change that left the body as it is.
 */
export async function beforeMerged(
  ctx: Reader,
  undone: Doc<"agentEdits">,
  last: Doc<"agentEdits"> | null,
): Promise<DocNode | null> {
  const merged = last && (await editMaking(ctx, last.noteId, last.runBaseVersion + 1));
  const since = merged?.mergedSince;
  if (!merged || since === undefined || undone.version <= since || undone.version > merged.runBaseVersion) {
    return null;
  }
  const first = await editMaking(ctx, undone.noteId, since + 1);
  const added = first && addedAround(parseDoc(first.doc), parseDoc(undone.doc));
  return added && withAdditions(parseDoc(merged.doc), added);
}

/**
 * What stands above and below all of `before` in `after`. Items that go on
 * with the list `before` ends in are below, as a list. On an empty 노트 all
 * of it is above.
 */
function addedAround(before: DocNode, after: DocNode): Additions | null {
  const [old] = withoutEmptyLine(before.content ?? []);
  const [blocks] = withoutEmptyLine(after.content ?? []);
  const was = old.slice(0, -1).map((block) => JSON.stringify(block));
  const is = blocks.map((block) => JSON.stringify(block));
  const last = old.at(-1);
  if (last === undefined) {
    return { above: blocks, below: [] };
  }
  for (let at = blocks.length - old.length; at >= 0; at -= 1) {
    const end = at + was.length;
    const more = was.every((block, i) => block === is[at + i]) ? moreItems(last, blocks[end]) : null;
    if (more !== null) {
      return { above: blocks.slice(0, at), below: [...more, ...blocks.slice(end + 1)] };
    }
  }
  return null;
}

/** What `now` has after all of `was`, as a list of its own. Null when it is not `was` gone on with. */
function moreItems({ content: had = [], ...was }: DocNode, { content: has = [], ...now }: DocNode): DocNode[] | null {
  const items = had.length;
  const isSame = JSON.stringify([was, had]) === JSON.stringify([now, has.slice(0, items)]);
  if (!isSame) {
    return null;
  }
  if (has.length === items) {
    return [];
  }
  return was.type.endsWith("List") ? [{ type: was.type, content: has.slice(items) }] : null;
}

export const withAdditions = (doc: DocNode, { above, below }: Additions): DocNode => ({
  ...doc,
  content: [...above, ...beforeEmptyLine(doc.content ?? [], (blocks) => joinBlocks(blocks, below))],
});
