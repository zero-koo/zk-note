/**
 * A 태스크's detail as it is stored, and back (ADR-0012, ADR-0014). The
 * detail is what sits under a checkbox's line in a 노트: the item's blocks
 * after its first line. It is stored on the 태스크 (`tasks.detail`) as the
 * JSON of those blocks, a checkbox among them kept as a reference
 * (`stripTasks`). Empty lines at its end are not part of it, and a detail of
 * nothing else is "".
 */

import type { Editor } from "@tiptap/core";
import { Fragment, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { type DocNode, parseDetail, withDropped } from "../../../convex/noteDoc.ts";
import { stripTasks, withWaiting } from "./task-refs.ts";
import { fromStored, toStored } from "./tones.ts";
import { isKnown, knownPart } from "./unknown.ts";

export interface DetailCodec {
  write: (blocks: Fragment) => string;
  /** Without what this app does not know. A detail not all known must not be written back. */
  read: (detail: string) => Fragment;
  /** Whether this app knows all that is in it (ADR-0034). */
  knows: (detail: string) => boolean;
}

export function detailCodec(editor: Editor): DetailCodec {
  return {
    write(blocks) {
      const kept: ProseMirrorNode[] = [];
      blocks.forEach((block) => kept.push(block));
      while (kept.length > 0 && isEmptyLine(kept[kept.length - 1])) {
        kept.pop();
      }
      if (kept.length === 0) {
        return "";
      }
      return JSON.stringify(toStored(kept.map((block) => stripTasks(block.toJSON() as DocNode))));
    },
    read(detail) {
      const doc = withWaiting(knownPart(editor.schema, parseDetail(detail)));
      return Fragment.fromJSON(editor.schema, fromStored(doc).content);
    },
    knows: (detail) => isKnown(editor.schema, parseDetail(detail)),
  };
}

/** An unsent detail, with what an app from before left out of it, as the server will put it back over `kept` (ADR-0034). */
export const unsentOver = (unsent: string, kept: string): string =>
  unsent && JSON.stringify(withDropped(parseDetail(unsent), parseDetail(kept)).content);

function isEmptyLine(block: ProseMirrorNode): boolean {
  return block.type.name === "paragraph" && block.content.size === 0;
}
