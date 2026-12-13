/**
 * A 태스크's detail as it is stored, and back (ADR-0012, ADR-0014). The
 * detail is what sits under a checkbox's line in a 노트: the item's blocks
 * after its first line. It is stored on the 태스크 (`tasks.detail`) as the
 * JSON of those blocks, a checkbox among them kept as a reference
 * (`stripTasks`). Empty lines at its end are not part of it, and a detail of
 * nothing else is "".
 */

import { createNodeFromContent, type Editor } from "@tiptap/core";
import { Fragment, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { DocNode } from "../../../convex/noteDoc";
import { parseDetail, stripTasks } from "./task-refs";

export interface DetailCodec {
  write(blocks: Fragment): string;
  read(detail: string): Fragment;
}

interface MarkdownStorage {
  markdown: { parser: { parse(markdown: string): string } };
}

export function detailCodec(editor: Editor): DetailCodec {
  const { markdown } = editor.storage as unknown as MarkdownStorage;
  return {
    write(blocks) {
      const kept: ProseMirrorNode[] = [];
      blocks.forEach((block) => kept.push(block));
      while (kept.length > 0 && isEmptyLine(kept[kept.length - 1])) kept.pop();
      if (kept.length === 0) return "";
      return JSON.stringify(kept.map((block) => stripTasks(block.toJSON() as DocNode)));
    },
    read(detail) {
      const blocks = parseDetail(detail);
      if (blocks) return Fragment.fromJSON(editor.schema, blocks);
      const content = createNodeFromContent(markdown.parser.parse(detail), editor.schema);
      return content instanceof Fragment ? content : Fragment.from(content);
    },
  };
}

/**
 * A detail written as markdown, before ADR-0014. Reading one gives the
 * blocks it meant; writing them back stores it as JSON from then on.
 */
export function isLegacyDetail(detail: string | undefined): boolean {
  return detail !== undefined && parseDetail(detail) === null;
}

function isEmptyLine(block: ProseMirrorNode): boolean {
  return block.type.name === "paragraph" && block.content.size === 0;
}
