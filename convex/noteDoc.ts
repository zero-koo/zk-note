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

/** The largest document a body may hold, in UTF-8 bytes. */
export const BODY_MAX_BYTES = 1_000_000;

/**
 * What one `noteBodies` record may take: under Convex's 1 MiB, leaving room
 * for the record's other fields. The search text gets what the document
 * leaves of it.
 */
const RECORD_MAX_BYTES = 1_040_000;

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
export const docLinkIds = (doc: DocNode): string[] => attrIds(doc, "wikiLink", "noteId");

/** The 태스크 ids the body's checkboxes carry, without repeats, in document order. */
export const docTaskIds = (doc: DocNode): string[] => attrIds(doc, "taskItem", "taskId");

function attrIds(doc: DocNode, type: string, attr: string): string[] {
  const ids = new Set<string>();
  const walk = (node: DocNode) => {
    const id = node.type === type ? node.attrs?.[attr] : undefined;
    if (typeof id === "string" && id !== "") ids.add(id);
    for (const child of node.content ?? []) walk(child);
  };
  walk(doc);
  return [...ids];
}

/** A document's size as it is stored, in UTF-8 bytes. */
export function docBytes(doc: string): number {
  return new TextEncoder().encode(doc).length;
}

/**
 * `docText`, cut to fit in the record beside a document of `docSize` bytes.
 * Only a note near the size limit loses the end of its text from search.
 */
export function searchText(doc: DocNode, docSize: number): string {
  const text = docText(doc);
  const bytes = new TextEncoder().encode(text);
  const room = RECORD_MAX_BYTES - docSize;
  if (bytes.length <= room) return text;
  // A cut through a multi-byte character decodes to U+FFFD; drop it.
  return new TextDecoder().decode(bytes.slice(0, room)).replace(/\uFFFD$/, "");
}
