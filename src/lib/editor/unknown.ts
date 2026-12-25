/**
 * Bodies holding what this app does not know (ADR-0034). A newer app may
 * store a node or a mark this one has no type for. ProseMirror opens such a
 * document empty, and the next save would store that. So it is asked first,
 * and shown without what is not known, to be read only.
 */

import type { Schema } from "@tiptap/pm/model";
import type { DocNode } from "../../../convex/noteDoc.ts";

export function isKnown(schema: Schema, node: DocNode): boolean {
  return (
    node.type in schema.nodes &&
    (node.marks ?? []).every(({ type }) => type in schema.marks) &&
    (node.content ?? []).every((child) => isKnown(schema, child))
  );
}

const UNSEEN = "(이 버전에서 볼 수 없는 내용)";

/** `doc` for reading: a mark not known is left out, and a node not known gives way to what is in it. */
export function knownPart(schema: Schema, doc: DocNode): DocNode {
  const known = (node: DocNode, isInline: boolean): DocNode[] => {
    const type = schema.nodes[node.type];
    const holdsText = type ? type.inlineContent : node.content?.some((child) => child.type === "text") === true;
    const content = node.content?.flatMap((child) => known(child, holdsText));
    if (type) {
      const marks = node.marks?.filter((mark) => mark.type in schema.marks);
      return [{ ...node, ...(marks ? { marks } : {}), ...(content ? { content } : {}) }];
    }
    const inside = content?.length ? content : [{ type: "text", text: UNSEEN }];
    const isText = holdsText || !content?.length;
    return isText && !isInline ? [{ type: "paragraph", content: inside }] : inside;
  };
  return { ...doc, content: doc.content?.flatMap((child) => known(child, false)) };
}
