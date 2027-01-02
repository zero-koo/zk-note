// convex/agentAdditions.ts
//
// What agents put above and below a 노트's body while a device wrote on the
// body from before. Nothing of it stands on what the 소유자 wrote, so both can
// be kept in the one 노트 instead of a 충돌 사본 (ADR-0030).

import type { Doc } from "./_generated/dataModel.js";
import { type DocNode, parseDoc } from "./noteDoc.ts";
import { beforeEmptyLine, withoutEmptyLine } from "./noteLines.ts";
import type { Reader } from "./owner.ts";

export interface Additions {
  above: DocNode[];
  below: DocNode[];
}

/**
 * What agents added to the version `since` of `body`, `before` being the
 * document it had and `last` the latest of their changes. Null when anyone
 * else has saved since, or when they changed what was there.
 */
export async function addedByAgents(
  ctx: Reader,
  body: Doc<"noteBodies">,
  since: number,
): Promise<(Additions & { before: string; last: Doc<"agentEdits"> }) | null> {
  const editMaking = async (version: number) =>
    await ctx.db
      .query("agentEdits")
      .withIndex("by_note_and_version", (q) => q.eq("noteId", body.noteId).eq("version", version))
      .unique();
  const last = await editMaking(body.version);
  if (last === null || last.runBaseVersion > since) {
    return null;
  }
  const first = last.version === since + 1 ? last : await editMaking(since + 1);
  const added = first && addedAround(parseDoc(first.doc), parseDoc(body.doc));
  return added && { ...added, before: first.doc, last };
}

/** What stands above and below all of `before` in `after`. On an empty 노트 all of it is above. */
export function addedAround(before: DocNode, after: DocNode): Additions | null {
  const [old] = withoutEmptyLine(before.content ?? []);
  const [blocks] = withoutEmptyLine(after.content ?? []);
  const was = old.map((block) => JSON.stringify(block));
  const is = blocks.map((block) => JSON.stringify(block));
  for (let at = is.length - was.length; at >= 0; at -= 1) {
    if (was.every((block, i) => block === is[at + i])) {
      return { above: blocks.slice(0, at), below: blocks.slice(at + was.length) };
    }
  }
  return null;
}

export const withAdditions = (doc: DocNode, { above, below }: Additions): DocNode => ({
  ...doc,
  content: [...above, ...beforeEmptyLine(doc.content ?? [], (blocks) => [...blocks, ...below])],
});
