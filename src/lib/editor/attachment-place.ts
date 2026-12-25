/**
 * A file whose editor closed before it was an 첨부 (zk-note#115). It goes into
 * the 노트 all the same: by the next editor to open it, or else straight into
 * the stored body. Those two need not hold the same text as the editor that
 * closed, so its place is kept as one between the blocks of the body.
 */

import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { DocNode } from "../../../convex/noteDoc.ts";
import type { AttachingFile } from "../attaching.ts";

export interface Place {
  /** How many blocks of the body come before it. */
  index: number;
  /** The block at `index` is an empty line, which it takes the place of. */
  isEmptyLine: boolean;
}

export interface LeftFile {
  attaching: AttachingFile;
  place: Place;
}

/** The place nearest to the position `pos`: beside the block it is in, rather than in the middle of it. */
export function placeOf(doc: ProseMirrorNode, pos: number): Place {
  const $pos = doc.resolve(pos);
  const index = $pos.index(0);
  if ($pos.depth === 0) {
    return { index, isEmptyLine: false };
  }
  const block = $pos.node(1);
  if (block.isTextblock && block.content.size === 0) {
    return { index, isEmptyLine: true };
  }
  return { index: pos === $pos.start(1) ? index : index + 1, isEmptyLine: false };
}

/** The position of `place` in `doc`, or the end where it has fewer blocks by now. */
export function positionOf(doc: ProseMirrorNode, { index, isEmptyLine }: Place): number {
  let pos = 0;
  for (let i = 0; i < Math.min(index, doc.childCount); i++) {
    pos += doc.child(i).nodeSize;
  }
  const block = doc.maybeChild(index);
  return isEmptyLine && block?.isTextblock && block.content.size === 0 ? pos + 1 : pos;
}

const LINES = ["paragraph", "heading", "codeBlock"];

/** `place` in `doc`, a stored body, where what was an empty line may have been written in since. */
export function placeIn(doc: DocNode, { index, isEmptyLine }: Place): Place {
  const block = doc.content?.[index];
  return { index, isEmptyLine: isEmptyLine && block !== undefined && LINES.includes(block.type) && !block.content?.length };
}

/** `doc` with the 첨부 at `place`, one `placeIn` gave for it. */
export function withAttachmentAt(doc: DocNode, { index, isEmptyLine }: Place, attachmentId: string): DocNode {
  const blocks = doc.content ?? [];
  return {
    ...doc,
    content: [
      ...blocks.slice(0, index),
      { type: "attachment", attrs: { attachmentId } },
      ...blocks.slice(isEmptyLine ? index + 1 : index),
    ],
  };
}

/** Where `place` is once an 첨부 has gone in at `taken`. Of two at one place, the one that went in is first. */
export function placeAfter(place: Place, taken: Place): Place {
  if (place.index < taken.index) {
    return place;
  }
  if (!taken.isEmptyLine) {
    return { ...place, index: place.index + 1 };
  }
  return place.index === taken.index ? { index: place.index + 1, isEmptyLine: false } : place;
}
