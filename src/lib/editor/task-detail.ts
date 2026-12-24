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
import { type DocNode, parseDetail } from "../../../convex/noteDoc";
import { stripTasks, withWaiting } from "./task-refs";

export interface DetailCodec {
  write(blocks: Fragment): string;
  read(detail: string): Fragment;
}

export function detailCodec(editor: Editor): DetailCodec {
  return {
    write(blocks) {
      const kept: ProseMirrorNode[] = [];
      blocks.forEach((block) => kept.push(block));
      while (kept.length > 0 && isEmptyLine(kept[kept.length - 1])) kept.pop();
      if (kept.length === 0) return "";
      return JSON.stringify(kept.map((block) => stripTasks(block.toJSON() as DocNode)));
    },
    read(detail) {
      return Fragment.fromJSON(editor.schema, parseDetail(detail).content?.map(withWaiting));
    },
  };
}

function isEmptyLine(block: ProseMirrorNode): boolean {
  return block.type.name === "paragraph" && block.content.size === 0;
}
