/**
 * The slice of prosemirror-markdown's serializer state that the 노트
 * extensions touch. tiptap-markdown types its storage hooks loosely, and
 * prosemirror-markdown is not a direct dependency, so it is stated here
 * rather than imported.
 */

import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

export interface MarkdownSerializerState {
  write: (content: string) => void;
  text: (text: string, escape?: boolean) => void;
  renderInline: (parent: ProseMirrorNode) => void;
  render: (node: ProseMirrorNode, parent: ProseMirrorNode, index: number) => void;
  closeBlock: (node: ProseMirrorNode) => void;
}
