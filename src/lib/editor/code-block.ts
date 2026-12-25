/**
 * A 노트's code block, colored by its language (issue #11). Only the grammars listed
 * here ship with the app, to keep the desktop bundle small; highlight.js
 * gives each its aliases (`ts`, `sh`, `html`, `py`, ...).
 *
 * The node stays `codeBlock` with its `language` attribute, so stored bodies
 * (ADR-0014) open as before.
 */

import { mergeAttributes } from "@tiptap/core";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import bash from "highlight.js/lib/languages/bash";
import css from "highlight.js/lib/languages/css";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdown from "highlight.js/lib/languages/markdown";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import { createLowlight } from "lowlight";
import { known } from "../known.ts";

const lowlight = createLowlight({
  bash,
  css,
  javascript,
  json,
  markdown,
  python,
  rust,
  sql,
  typescript,
  xml,
  yaml,
});
// highlight.js keeps `shell` for console sessions, which it does not ship here.
lowlight.registerAlias({ bash: ["shell"] });

export const CodeBlock = CodeBlockLowlight.extend({
  // globals.css writes the language in the block's corner from this.
  renderHTML({ node, HTMLAttributes }) {
    const render = known(this.parent, "the code block's own renderHTML");
    return render.call(this, {
      node,
      HTMLAttributes: mergeAttributes(HTMLAttributes, { "data-language": node.attrs.language }),
    });
  },
}).configure({
  lowlight: {
    ...lowlight,
    // The extension guesses a language when the block names none or one not
    // listed above. A guess colors text as a language it is not, so such a
    // block stays plain text.
    highlightAuto: (value: string): ReturnType<typeof lowlight.highlightAuto> => ({
      type: "root",
      children: [{ type: "text", value }],
      data: { language: undefined, relevance: 0 },
    }),
  },
});
