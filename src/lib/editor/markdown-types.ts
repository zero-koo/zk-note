/**
 * The slice of prosemirror-markdown's serializer state that the 노트
 * extensions touch. tiptap-markdown types its storage hooks loosely, and
 * prosemirror-markdown is not a direct dependency, so it is stated here
 * rather than imported.
 */

import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

export interface MarkdownSerializerState {
  /** What has been written so far. Inline content is added once its block is done. */
  out: string;
  /** tiptap-markdown's own: the emphasis marks it has yet to trim. */
  inlines: unknown[];
  /** Inside `<url>`, where nothing is escaped. */
  inAutolink?: boolean;
  write: (content?: string) => void;
  text: (text: string, isEscaped?: boolean) => void;
  renderInline: (parent: ProseMirrorNode) => void;
  renderContent: (parent: ProseMirrorNode) => void;
  ensureNewLine: () => void;
  closeBlock: (node: ProseMirrorNode) => void;
}
