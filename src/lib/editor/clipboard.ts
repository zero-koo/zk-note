/** Putting whole blocks on the clipboard, and taking them from it, outside of a copy or paste the browser started. */

import { getTextSerializersFromSchema, type Editor, type TextSerializer } from "@tiptap/core";
import { DOMParser as BodyParser, Fragment, Slice, type Node as ProseMirrorNode } from "@tiptap/pm/model";

/** As ⌘C would. Fails when the browser does not let it. */
export async function writeBlocks({ view }: Editor, blocks: readonly ProseMirrorNode[]): Promise<void> {
  const content = Fragment.from(blocks);
  const { dom } = view.serializeForClipboard(new Slice(content, 0, 0));
  // The text that comes with it is of what is picked in the editor, whatever the blocks are.
  const writers: Record<string, TextSerializer> = getTextSerializersFromSchema(view.state.schema);
  const text = content.textBetween(
    0,
    content.size,
    "\n\n",
    (node) => writers[node.type.name]?.({ node } as Parameters<TextSerializer>[0]) ?? "",
  );
  const blob = (type: string, data: string) => ({ [type]: new Blob([data], { type }) });
  await navigator.clipboard.write([new ClipboardItem({ ...blob("text/html", dom.innerHTML), ...blob("text/plain", text) })]);
}

/** What is on the clipboard, as whole blocks or as pictures to attach. Fails when the browser does not let it. */
export async function readBlocks({ schema }: Editor): Promise<{ blocks: ProseMirrorNode[]; files: File[] }> {
  const items = await navigator.clipboard.read();
  const read = async (type: string) => {
    const item = items.find(({ types }) => types.includes(type));
    return item && (await (await item.getType(type)).text());
  };
  const html = await read("text/html");
  if (html) {
    const page = new DOMParser().parseFromString(html, "text/html");
    // Spaces were put in by whoever laid the page out, but not by an editor (as ProseMirror takes a paste).
    const isOurs = page.querySelector("[data-pm-slice]") !== null;
    const blocks = BodyParser.fromSchema(schema).parse(page.body, { preserveWhitespace: isOurs }).children.filter(isSaying);
    if (blocks.length > 0) return { blocks, files: [] };
  }
  const text = await read("text/plain");
  if (text) {
    const lines = text.replace(/\r\n?/g, "\n").split(/\n+/);
    return { blocks: lines.filter(Boolean).map((line) => schema.nodes.paragraph.create(null, schema.text(line))), files: [] };
  }
  const pictures = items.flatMap((item) => {
    const type = item.types.find((type) => type.startsWith("image/"));
    return type ? [{ item, type }] : [];
  });
  const files = pictures.map(
    async ({ item, type }) => new File([await item.getType(type)], `image.${type.slice(6)}`, { type }),
  );
  return { blocks: [], files: await Promise.all(files) };
}

const isSaying = (block: ProseMirrorNode) => !block.isTextblock || block.content.size > 0;
