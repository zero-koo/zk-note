/**
 * A 노트 document written out as markdown, for `.md` export (#13). Markdown
 * is only ever written, never read back (ADR-0014). Each node type the
 * 노트 extensions add writes its own markdown (`addStorage().markdown`).
 */

import { Editor, type JSONContent } from "@tiptap/core";
import { Markdown } from "tiptap-markdown";
import { noteExtensions } from "./extensions";

export function toMarkdown(doc: JSONContent): string {
  // html: true writes what markdown has no syntax for (a table cell of
  // several lines, an underline) as HTML instead of dropping it.
  const editor = new Editor({
    extensions: [...noteExtensions(), Markdown.configure({ html: true })],
    content: doc,
  });
  try {
    const { markdown } = editor.storage as unknown as { markdown: { getMarkdown: () => string } };
    return markdown.getMarkdown();
  } finally {
    editor.destroy();
  }
}
