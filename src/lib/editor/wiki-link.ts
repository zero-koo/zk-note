/**
 * `[[노트이름]]` — a link from one 노트 to another, kept in the markdown as
 * the literal text the 사용자 typed (ADR-0003).
 *
 * Moved from the ADR-0003 prototype (commit 55bb32a) without behavioural
 * change. The one thing that is easy to get wrong here, and that the
 * prototype paid for: tiptap-markdown parses markdown by rendering it to HTML
 * with markdown-it and handing that HTML to TipTap's parser. A markdown-it
 * rule alone produces a token nothing renders, and the link evaporates — the
 * renderer below is what turns the token into a `<span>` TipTap can read
 * back as this node (ADR-0003 함정 2).
 */

import { Node, mergeAttributes } from "@tiptap/core";
import type { MarkdownIt, MarkdownSerializerState } from "./markdown-types";

export const WikiLink = Node.create({
  name: "wikiLink",
  group: "inline",
  inline: true,
  atom: true,

  addAttributes() {
    return {
      target: { default: "" },
    };
  },

  parseHTML() {
    return [
      {
        tag: "span[data-wiki-link]",
        getAttrs: (el: HTMLElement) => ({
          target: el.getAttribute("data-target") ?? "",
        }),
      },
    ];
  },

  renderHTML({ HTMLAttributes, node }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        "data-wiki-link": "",
        "data-target": node.attrs.target,
        class: "wiki-link",
      }),
      `[[${node.attrs.target}]]`,
    ];
  },

  addStorage() {
    return {
      markdown: {
        serialize(
          state: MarkdownSerializerState,
          node: { attrs: { target: string } },
        ) {
          state.write(`[[${node.attrs.target}]]`);
        },
        parse: {
          setup(md: MarkdownIt) {
            md.inline.ruler.before("link", "wiki_link", wikiLinkRule);
            md.renderer.rules.wiki_link = (tokens, idx) => {
              const target = tokens[idx].attrGet?.("target") ?? "";
              const esc = md.utils.escapeHtml(target);
              return `<span data-wiki-link data-target="${esc}">[[${esc}]]</span>`;
            };
          },
        },
      },
    };
  },
});

/** markdown-it inline rule: `[[target]]` → a `wiki_link` token. */
function wikiLinkRule(
  state: {
    src: string;
    pos: number;
    posMax: number;
    push: (
      type: string,
      tag: string,
      nesting: number,
    ) => { attrs?: unknown[][] | null };
  },
  silent: boolean,
): boolean {
  const start = state.pos;
  if (state.src.charCodeAt(start) !== 0x5b /* [ */) return false;
  if (state.src.charCodeAt(start + 1) !== 0x5b) return false;

  const close = state.src.indexOf("]]", start + 2);
  if (close === -1 || close > state.posMax) return false;

  const target = state.src.slice(start + 2, close);
  if (target.includes("[") || target.includes("]") || target.includes("\n"))
    return false;

  if (!silent) {
    const token = state.push("wiki_link", "span", 0);
    token.attrs = [["target", target]];
  }
  state.pos = close + 2;
  return true;
}
