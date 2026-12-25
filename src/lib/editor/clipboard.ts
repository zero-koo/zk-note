/** What a copy is as text, and putting whole blocks on the clipboard and taking them from it, outside of a copy or paste the browser started. */

import { type Editor, Extension } from "@tiptap/core";
import { DOMParser as BodyParser, Fragment, type Node as ProseMirrorNode, Slice } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { wikiLinkText } from "./wiki-link.ts";

const LINE_BREAKS = /\n+/u;

/**
 * The text of what is copied, for where only text can be pasted (zk-note#92). Tiptap's own is of what is picked in the
 * editor, which copying whole blocks is not, and leaves out what is no text.
 */
export const CopiedText = Extension.create({
  name: "copiedText",
  addProseMirrorPlugins() {
    const { editor } = this;
    return [
      new Plugin({
        props: {
          clipboardTextSerializer: ({ content }) => textOf(editor, content),
        },
      }),
    ];
  },
});

const textOf = (editor: Editor, content: Fragment) =>
  content.textBetween(0, content.size, "\n\n", (leaf) => nameOf(editor, leaf));

/** What stands in text for a node that holds none. */
function nameOf(editor: Editor, { type, attrs }: ProseMirrorNode): string {
  switch (type.name) {
    case "hardBreak":
      return "\n";
    case "wikiLink":
      return wikiLinkText(attrs.target);
    case "attachment":
      return editor.storage.attachment.names.get(attrs.attachmentId) ?? "";
    default:
      return "";
  }
}

/** As ⌘C would. Fails when the browser does not let it. */
export async function writeBlocks(editor: Editor, blocks: readonly ProseMirrorNode[]): Promise<void> {
  const content = Fragment.from(blocks);
  const { dom } = editor.view.serializeForClipboard(new Slice(content, 0, 0));
  // Not the text that comes with `dom`: where these blocks have none, it is of what is picked in the editor.
  const text = textOf(editor, content);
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
    if (blocks.length > 0) {
      return { blocks, files: [] };
    }
  }
  const text = await read("text/plain");
  if (text) {
    const lines = text.replace(/\r\n?/gu, "\n").split(LINE_BREAKS);
    return { blocks: lines.filter(Boolean).map((line) => schema.nodes.paragraph.create(null, schema.text(line))), files: [] };
  }
  const pictures = items.flatMap((item) => {
    const type = item.types.find((each) => each.startsWith("image/"));
    return type ? [{ item, type }] : [];
  });
  const files = pictures.map(
    async ({ item, type }) => new File([await item.getType(type)], `image.${type.slice(6)}`, { type }),
  );
  return { blocks: [], files: await Promise.all(files) };
}

const isSaying = (block: ProseMirrorNode) => !block.isTextblock || block.content.size > 0;
