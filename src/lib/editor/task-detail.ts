/**
 * A 태스크's detail as markdown, and back (ADR-0012). The detail is what sits
 * under a checkbox's line in a 노트: the item's blocks after its first line.
 * It is stored on the 태스크 (`tasks.detail`) in the same markdown a 노트
 * saves, written and read by the 노트's own extension set.
 */

import { createNodeFromContent, type Editor } from "@tiptap/core";
import { Fragment } from "@tiptap/pm/model";

export interface DetailCodec {
  write(blocks: Fragment): string;
  read(markdown: string): Fragment;
}

interface MarkdownStorage {
  markdown: {
    serializer: { serialize(doc: unknown): string };
    parser: { parse(markdown: string): string };
  };
}

export function detailCodec(editor: Editor): DetailCodec {
  const { markdown } = editor.storage as unknown as MarkdownStorage;
  return {
    write(blocks) {
      if (blocks.size === 0) return "";
      return markdown.serializer.serialize(editor.schema.topNodeType.create(null, blocks)).trim();
    },
    read(text) {
      if (text.trim() === "") return Fragment.empty;
      const content = createNodeFromContent(markdown.parser.parse(text), editor.schema);
      return content instanceof Fragment ? content : Fragment.from(content);
    },
  };
}
