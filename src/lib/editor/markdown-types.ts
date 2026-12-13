/**
 * The slices of markdown-it and prosemirror-markdown's serializer state that
 * the 노트 extensions touch. tiptap-markdown types its storage hooks loosely,
 * and neither library is a direct dependency, so these are stated here rather
 * than imported.
 */

import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

export interface MarkdownIt {
  inline: { ruler: { before: (a: string, b: string, c: unknown) => void } };
  renderer: {
    rules: Record<
      string,
      | ((
          tokens: Array<{ attrGet?: (name: string) => string | null }>,
          idx: number,
        ) => string)
      | undefined
    >;
  };
  utils: { escapeHtml: (s: string) => string };
}

export interface MarkdownSerializerState {
  write: (content: string) => void;
  text: (text: string, escape?: boolean) => void;
  renderInline: (parent: ProseMirrorNode) => void;
  render: (node: ProseMirrorNode, parent: ProseMirrorNode, index: number) => void;
  closeBlock: (node: ProseMirrorNode) => void;
}
