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
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  content?: DocNode[];
  /**
   * The names of the color and 음영 of this piece of text (ADR-0034). Beside
   * the marks, not one of them: an app from before empties a 노트 holding a
   * mark it does not know, and reads past a key.
   */
  color?: string;
  highlight?: string;
  /** On a body's first block: the app that wrote it knows of colors, so one that is not there was taken off. */
  knowsTones?: true;
  /** On a detail's paragraph: a line an agent wrote before its Markdown was read (`agentDetail.ts`). An app drops it. */
  asTyped?: true;
}

/** A node whose `content` is there, be it empty. */
export interface HolderNode extends DocNode {
  content: DocNode[];
}

/** What a new 노트 starts with: the document TipTap makes for an empty editor. */
export const EMPTY_DOC = JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] });

/** The version of the empty body a new 노트 starts with. */
export const FIRST_VERSION = 1;

/** The largest document a body may hold, in UTF-8 bytes. */
export const BODY_MAX_BYTES = 1_000_000;

/**
 * What one `noteBodies` record may take: under Convex's 1 MiB, leaving room
 * for the record's other fields. The search text gets what the document
 * leaves of it.
 */
const RECORD_MAX_BYTES = 1_040_000;

const CUT_CHARACTER = /\uFFFD$/u;

/** Parse a stored or submitted body. Throws on anything that is not a document. */
export function parseDoc(json: string): DocNode {
  let doc: unknown;
  try {
    doc = JSON.parse(json);
  } catch {
    // biome-ignore lint/style/useErrorCause: `JSON.parse` quotes what it could not read, and a log must not have what a 노트 says.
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
    if (node.type === "text") {
      parts.push(node.text ?? "");
    } else if (node.type === "wikiLink") {
      parts.push(` ${String(node.attrs?.target ?? "")} `);
    } else if (node.type === "hardBreak") {
      parts.push("\n");
    }
    if (node.content === undefined) {
      return;
    }
    for (const child of node.content) {
      walk(child);
    }
    parts.push("\n");
  };
  walk(doc);
  return parts.join("").replace(/\n+/gu, "\n").trim();
}

/**
 * A title as it can stand between `[[` and `]]`. Brackets and line breaks
 * would end the link early, so they are dropped; the id, not the name, says
 * where the link goes.
 */
export function linkName(title: string): string {
  return title.replace(/[[\]\r\n]/gu, "");
}

/** The 노트 ids the body's links carry, without repeats, in document order. */
export const docLinkIds = (doc: DocNode): string[] => attrIds(doc, "wikiLink", "noteId");

/** The 태스크 ids the body's checkboxes carry, without repeats, in document order. */
export const docTaskIds = (doc: DocNode): string[] => attrIds(doc, "taskItem", "taskId");

/** The 첨부 ids the body's 첨부 blocks carry, without repeats, in document order. */
export const docAttachmentIds = (doc: DocNode): string[] => attrIds(doc, "attachment", "attachmentId");

/**
 * A 태스크's detail as stored (`tasks.detail`, the JSON of its blocks) as
 * one document, so what reads a 노트 body reads it too. The empty detail
 * holds no blocks.
 */
export function parseDetail(detail: string): DocNode {
  const content: unknown = detail === "" ? [] : JSON.parse(detail);
  if (!Array.isArray(content)) {
    throw new Error("Task detail is not a list of blocks");
  }
  return { type: "doc", content: content as DocNode[] };
}

/**
 * Whether a list item is a 단순 체크박스 (ADR-0032), and ticked: its `checked`.
 * `null` for a plain bullet or number.
 */
export function plainCheck(node: DocNode): boolean | null {
  const checked = node.type === "listItem" ? node.attrs?.checked : undefined;
  return typeof checked === "boolean" ? checked : null;
}

/**
 * `next`, with the 단순 체크박스 of `last` an app from before them dropped put
 * back (ADR-0032). Such an app writes a list item without `checked` at all,
 * where one that knows them writes null for a bullet. So does this, for a
 * bullet beside them: a body holding any says of each item which it is.
 * Items are told apart by their line, those with the same line by their
 * order: one whose line that app changed stays a bullet.
 */
export function withPlainChecks(next: DocNode, last: DocNode): DocNode {
  const checksOf = new Map<string, (boolean | null)[]>();
  let hasPlain = false;
  const collect = (node: DocNode) => {
    if (node.type === "listItem") {
      const line = lineKey(node.content?.[0]);
      const checked = plainCheck(node);
      hasPlain ||= checked !== null;
      checksOf.set(line, [...(checksOf.get(line) ?? []), checked]);
    }
    node.content?.forEach(collect);
  };
  collect(last);
  if (!hasPlain) {
    return next;
  }
  const put = (node: DocNode): DocNode => {
    const inner = node.content && { content: node.content.map(put) };
    if (node.type !== "listItem") {
      return { ...node, ...inner };
    }
    const checked = checksOf.get(lineKey(node.content?.[0]))?.shift() ?? null;
    return { ...node, attrs: { checked, ...node.attrs }, ...inner };
  };
  return put(next);
}

/** `blocks`, a whole body or 상세, as an app that knows of colors writes them (ADR-0034). */
export const knowingTones = (blocks: DocNode[]): DocNode[] =>
  blocks.map((block, i) => (i === 0 ? { ...block, knowsTones: true } : block));

/**
 * `next`, with the colors and 음영 of `last` an app from before them dropped
 * put back (ADR-0034). Lines are told apart by what they say, those that say
 * the same by their order: one whose text that app changed has none.
 */
export function withTones(next: DocNode, last: DocNode): DocNode {
  if (next.content?.[0]?.knowsTones) {
    return next;
  }
  // Not of the block, which that app may have made a heading.
  const saysOf = (node: HolderNode) => node.content.map(lineKey).join("");
  const linesOf = new Map<string, HolderNode[]>();
  let hasTones = false;
  const collect = (node: DocNode) => {
    if (!isLine(node)) {
      return node.content?.forEach(collect);
    }
    hasTones ||= node.content.some(({ color, highlight }) => color !== undefined || highlight !== undefined);
    linesOf.set(saysOf(node), [...(linesOf.get(saysOf(node)) ?? []), node]);
  };
  collect(last);
  if (!hasTones) {
    return next;
  }
  const put = (node: DocNode): DocNode => {
    if (!isLine(node)) {
      return node.content ? { ...node, content: node.content.map(put) } : node;
    }
    const line = linesOf.get(saysOf(node))?.shift();
    return line ? { ...node, content: toned(node.content, line.content) } : node;
  };
  return put(next);
}

/** Whether any text in `node` has a color or 음영. */
export const hasColor = ({ color, highlight, content }: DocNode): boolean =>
  color !== undefined || highlight !== undefined || content?.some(hasColor) === true;

/** What an app from before 단순 체크박스 or colors dropped of `last` when it wrote `next`, put back. */
export const withDropped = (next: DocNode, last: DocNode): DocNode => withTones(withPlainChecks(next, last), last);

/** A block of text that can have colors. */
const isLine = (node: DocNode): node is HolderNode => node.type !== "codeBlock" && node.content?.some(isInline) === true;

/** `inline` in the colors of `like`, which says the same but may be cut into other pieces. */
function toned(inline: DocNode[], like: DocNode[]): DocNode[] {
  const pieces = like.flatMap((node) => new Array(node.text?.length ?? 1).fill(node));
  let at = 0;
  return inline.flatMap((node) => {
    const length = node.text?.length ?? 1;
    const under = pieces.slice(at, at + length);
    at += length;
    const parts: DocNode[] = [];
    for (let start = 0, stop = 0; start < length; start = stop) {
      while (stop < length && under[stop] === under[start]) {
        stop += 1;
      }
      const { color, highlight } = under[start];
      parts.push({
        ...node,
        ...(node.text === undefined ? {} : { text: node.text.slice(start, stop) }),
        ...(color === undefined ? {} : { color }),
        ...(highlight === undefined ? {} : { highlight }),
      });
    }
    return parts;
  });
}

/** What a line says, the same after a 노트 it links to is renamed. */
function lineKey(node: DocNode | undefined): string {
  if (node === undefined) {
    return "";
  }
  const { type, text, attrs, content } = node;
  if (type === "text") {
    return text ?? "";
  }
  const shows = attrs?.noteId ?? attrs?.target ?? attrs?.src ?? "";
  return `<${type} ${String(shows)}>${(content ?? []).map(lineKey).join("")}`;
}

function attrIds(doc: DocNode, type: string, attr: string): string[] {
  const ids = new Set<string>();
  const walk = (node: DocNode) => {
    const id = node.type === type ? node.attrs?.[attr] : undefined;
    if (typeof id === "string" && id !== "") {
      ids.add(id);
    }
    for (const child of node.content ?? []) {
      walk(child);
    }
  };
  walk(doc);
  return [...ids];
}

/** The text around a 노트 link in its block, which a backlink previews. */
export interface LinkContext {
  before: string;
  after: string;
}

const CONTEXT_BEFORE_CHARS = 40;
const CONTEXT_AFTER_CHARS = 160;

/**
 * For each 노트 id the body links to, the text of the block around its first
 * link. Other links in the block read as their names. The text before is cut
 * from the front so the link stays in a two-line preview.
 */
export function docLinkContexts(doc: DocNode): Map<string, LinkContext> {
  const contexts = new Map<string, LinkContext>();
  const walk = (node: DocNode) => {
    const inline = node.content ?? [];
    if (!inline.some(isInline)) {
      inline.forEach(walk);
      return;
    }
    const parts = inline.map(inlinePart);
    inline.forEach((child, i) => {
      const id = child.type === "wikiLink" ? child.attrs?.noteId : undefined;
      if (typeof id !== "string" || id === "" || contexts.has(id)) {
        return;
      }
      const before = parts.slice(0, i).join("").trimStart();
      const after = parts
        .slice(i + 1)
        .join("")
        .trimEnd();
      contexts.set(id, {
        before: before.length > CONTEXT_BEFORE_CHARS ? `…${before.slice(-CONTEXT_BEFORE_CHARS).trimStart()}` : before,
        after: after.slice(0, CONTEXT_AFTER_CHARS),
      });
    });
  };
  walk(doc);
  return contexts;
}

const isInline = (node: DocNode) => node.type === "text" || node.type === "wikiLink" || node.type === "hardBreak";

function inlinePart(node: DocNode): string {
  if (node.type === "text") {
    return node.text ?? "";
  }
  if (node.type === "wikiLink") {
    return String(node.attrs?.target ?? "");
  }
  return " ";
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
  if (bytes.length <= room) {
    return text;
  }
  // A cut through a multi-byte character decodes to U+FFFD; drop it.
  return new TextDecoder().decode(bytes.slice(0, room)).replace(CUT_CHARACTER, "");
}
