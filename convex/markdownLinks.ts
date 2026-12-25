// convex/markdownLinks.ts
//
// 노트 links in Markdown an agent reads and writes (ADR-0035). `[[회의록]]`
// says a name and not which 노트, so a link that was read and written back
// takes its id from the body it was read in. Pure functions only.

import { type DocNode, linkName } from "./noteDoc.ts";

/** `node` with each link by the name its 노트 has now, for those in `titles`. */
export function withTitles(node: DocNode, titles: ReadonlyMap<string, string>): DocNode {
  const title = node.type === "wikiLink" ? linkName(titles.get(String(node.attrs?.noteId)) ?? "") : "";
  if (title !== "") {
    return { ...node, attrs: { ...node.attrs, target: title } };
  }
  return node.content ? { ...node, content: node.content.map((child) => withTitles(child, titles)) } : node;
}

/**
 * `nodes` with an id on each link that `sources`, looked through in turn,
 * have one of the same name for. When a name is of several 노트, they are
 * given out in the order they stand there.
 */
export function relinked(nodes: DocNode[], sources: DocNode[]): DocNode[] {
  const known = sources.map(linkIds);
  const relink = (node: DocNode): DocNode => {
    if (node.type !== "wikiLink") {
      return node.content ? { ...node, content: node.content.map(relink) } : node;
    }
    const ids = known.map((names) => names.get(String(node.attrs?.target))).find((found) => found !== undefined);
    if (ids === undefined) {
      return node;
    }
    return { ...node, attrs: { ...node.attrs, noteId: ids.length > 1 ? ids.shift() : ids[0] } };
  };
  return nodes.map(relink);
}

function linkIds(root: DocNode): Map<string, string[]> {
  const names = new Map<string, string[]>();
  const walk = ({ type, attrs, content }: DocNode) => {
    if (type === "wikiLink" && typeof attrs?.noteId === "string") {
      const name = String(attrs.target);
      names.set(name, [...(names.get(name) ?? []), attrs.noteId]);
    }
    content?.forEach(walk);
  };
  walk(root);
  return names;
}
