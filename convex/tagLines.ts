// convex/tagLines.ts
//
// 태그 an agent puts on a 노트 and takes off (ADR-0040). A 태그 is text in the
// body (ADR-0038), so one put on is written at its end, in a paragraph of 태그
// and nothing else. One taken off goes whole from any such paragraph; anywhere
// else it is a word of the 소유자's, which stays and loses its `#`. Pure
// functions only.

import { type DocNode, hasColor } from "./noteDoc.ts";
import { appendBlocks } from "./noteLines.ts";
import { isTagLine, lineTags, unhashed, withCuts } from "./tagText.ts";

/** `doc` with `tags`, which it does not have, at its end: in the paragraph of 태그 it ends in, or in a new one. */
export function withTags(doc: DocNode, tags: readonly string[]): DocNode {
  if (tags.length === 0) {
    return doc;
  }
  const written = tags.map((tag) => `#${tag}`).join(" ");
  const blocks = doc.content ?? [];
  let at = blocks.length - 1;
  while (blocks[at]?.type === "paragraph" && !blocks[at].content?.length) {
    at -= 1;
  }
  const last = blocks[at];
  if (!isTagLine(last)) {
    return appendBlocks(doc, [{ blocks: [{ type: "paragraph", content: [{ type: "text", text: written }] }] }]);
  }
  const longer = { ...last, content: withText(last.content, ` ${written}`) };
  return { ...doc, content: blocks.map((block, i) => (i === at ? longer : block)) };
}

/** `inline` with `text` at its end, in the last piece when that is plain: the editor keeps no two alike side by side. */
function withText(inline: DocNode[], text: string): DocNode[] {
  const last = inline[inline.length - 1];
  const isPlain = last.type === "text" && !last.marks?.length && !hasColor(last);
  if (!isPlain) {
    return [...inline, { type: "text", text }];
  }
  return [...inline.slice(0, -1), { ...last, text: last.text + text }];
}

/** `doc` without `tags`. Those under one of them stay: they are 태그 of their own. */
export function withoutTags(doc: DocNode, tags: ReadonlySet<string>): DocNode {
  const blocks = (doc.content ?? []).flatMap((block) => {
    if (!isTagLine(block)) {
      return [block];
    }
    const found = lineTags(block.content);
    const firstKept = found.findIndex(({ tag }) => !tags.has(tag));
    if (firstKept === -1) {
      return [];
    }
    const cuts = found.flatMap(({ tag, from, to }, i) => {
      if (!tags.has(tag)) {
        return [];
      }
      // The space beside a 태그 goes with it, on the side away from those that stay.
      return [i < firstKept ? { start: from, end: to + 1, put: "" } : { start: from - 1, end: to, put: "" }];
    });
    return [{ ...block, content: withCuts(block.content, cuts) }];
  });
  return unhashed({ ...doc, content: blocks.length === 0 ? [{ type: "paragraph" }] : blocks }, tags);
}
