// convex/noteDoc.ts
//
// A 노트's body as stored: one ProseMirror JSON document, kept as a string
// (ADR-0014). Pure functions only, shared by the backend — which derives the
// search text and the linked 노트 from it on every save — and by the editor,
// which checks the size limit before sending.

/** A ProseMirror JSON node, as far as the backend reads one. */
export interface DocNode {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  content?: DocNode[];
}

/** What a new 노트 starts with: the document TipTap makes for an empty editor. */
export const EMPTY_DOC = JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] });

/**
 * The most a body may take, counting the document and its search text
 * together — both live in one `noteBodies` record, and Convex refuses a
 * record past 1 MiB. The rest of 1 MiB is headroom for the record's other
 * fields.
 */
export const BODY_MAX_BYTES = 1_000_000;

/** Parse a stored or submitted body. Throws on anything that is not a document. */
export function parseDoc(json: string): DocNode {
  let doc: unknown;
  try {
    doc = JSON.parse(json);
  } catch {
    throw new Error("Note body is not JSON");
  }
  if (typeof doc !== "object" || doc === null || (doc as DocNode).type !== "doc") {
    throw new Error("Note body is not a document");
  }
  return doc as DocNode;
}

/**
 * The text a body search matches: every text node and every 노트 link's
 * name, one line per block. A link's name is padded with spaces so it stays a
 * word of its own next to the text around it.
 */
export function docText(doc: DocNode): string {
  const parts: string[] = [];
  const walk = (node: DocNode) => {
    if (node.type === "text") parts.push(node.text ?? "");
    else if (node.type === "wikiLink") parts.push(` ${String(node.attrs?.target ?? "")} `);
    else if (node.type === "hardBreak") parts.push("\n");
    if (node.content === undefined) return;
    for (const child of node.content) walk(child);
    parts.push("\n");
  };
  walk(doc);
  return parts.join("").replace(/\n+/g, "\n").trim();
}

/** The 노트 ids the body's links carry, without repeats, in document order. */
export function docLinkIds(doc: DocNode): string[] {
  const ids = new Set<string>();
  const walk = (node: DocNode) => {
    const noteId = node.type === "wikiLink" ? node.attrs?.noteId : undefined;
    if (typeof noteId === "string" && noteId !== "") ids.add(noteId);
    for (const child of node.content ?? []) walk(child);
  };
  walk(doc);
  return [...ids];
}

/** Bytes a body takes in its record: the document plus its search text. */
export function bodyBytes(doc: string, text: string): number {
  const encoder = new TextEncoder();
  return encoder.encode(doc).length + encoder.encode(text).length;
}
