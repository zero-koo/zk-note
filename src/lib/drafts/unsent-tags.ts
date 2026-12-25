/**
 * The 태그 of 노트 whose body the server does not have yet (ADR-0038). They are
 * read from the body itself, by the same rules as the server's, and laid over
 * `tags.list` by `useTaggedNotes`. They are kept apart from the overlay
 * (overlay.ts), which draws every list again when it changes: these change
 * with the typing.
 */
import { parseDoc } from "../../../convex/noteDoc.ts";
import { docTags } from "../../../convex/tagText.ts";
import type { BodyEdit, TrashEdit } from "./edits.ts";

export interface UnsentTags {
  title: string;
  tags: readonly string[];
}

const known = new WeakMap<BodyEdit, readonly string[]>();
function tagsOf(edit: BodyEdit): readonly string[] {
  let tags = known.get(edit);
  if (tags === undefined) {
    tags = edit.doc.includes("#") ? docTags(parseDoc(edit.doc)) : [];
    known.set(edit, tags);
  }
  return tags;
}

/** By 노트, those of `bodies` outside the 휴지통. It is `last` itself when nothing changed. */
export function unsentTags(
  bodies: readonly BodyEdit[],
  { titles, trashes }: { titles: ReadonlyMap<string, string>; trashes: ReadonlyMap<string, TrashEdit> },
  last: ReadonlyMap<string, UnsentTags>,
): ReadonlyMap<string, UnsentTags> {
  const next = new Map<string, UnsentTags>();
  for (const edit of bodies) {
    const { noteId } = edit;
    if (trashes.get(noteId)?.to === true) {
      continue;
    }
    const mine = { title: titles.get(noteId) ?? edit.title, tags: tagsOf(edit) };
    const before = last.get(noteId);
    next.set(noteId, before && isSame(before, mine) ? before : mine);
  }
  return next.size === last.size && [...next].every(([noteId, mine]) => last.get(noteId) === mine) ? last : next;
}

const isSame = (a: UnsentTags, b: UnsentTags) =>
  a.title === b.title && a.tags.length === b.tags.length && a.tags.every((tag, i) => tag === b.tags[i]);
