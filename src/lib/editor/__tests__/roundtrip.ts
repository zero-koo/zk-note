/**
 * Markdown → TipTap → markdown through the real 노트 extension set, measured
 * the way ADR-0003 measured it: byte equality is one axis, and "does the
 * output parse back to the same document" is the other. A reformat fails the
 * first and passes the second; only failing the second is lost content.
 */

import { Editor } from "@tiptap/core";
import { getMarkdown, noteExtensions } from "../extensions";

export interface RoundTrip {
  input: string;
  output: string;
  doc: unknown;
  /** Input and output equal, ignoring trailing whitespace. */
  lossless: boolean;
  /** Output parses back to the same document. */
  stable: boolean;
  error: string | null;
}

export type Verdict = "보존" | "서식변형" | "손실";

export function verdict(r: RoundTrip): Verdict {
  if (r.error !== null || !r.stable) return "손실";
  return r.lossless ? "보존" : "서식변형";
}

let editor: Editor | null = null;

function headless(): Editor {
  editor ??= new Editor({ extensions: noteExtensions(), content: "" });
  return editor;
}

/** The shared headless editor, loaded with `markdown`. */
export function load(markdown: string): Editor {
  const e = headless();
  e.commands.setContent(markdown);
  return e;
}

export function roundTrip(markdown: string): RoundTrip {
  try {
    const e = headless();
    e.commands.setContent(markdown);
    const doc = e.getJSON();
    const output = getMarkdown(e);

    e.commands.setContent(output);
    const doc2 = e.getJSON();

    return {
      input: markdown,
      output,
      doc,
      lossless: normalise(markdown) === normalise(output),
      stable: JSON.stringify(doc) === JSON.stringify(doc2),
      error: null,
    };
  } catch (err) {
    return {
      input: markdown,
      output: "",
      doc: null,
      lossless: false,
      stable: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function normalise(s: string): string {
  return s
    .split("\n")
    .map((l) => l.replace(/\s+$/, ""))
    .join("\n")
    .replace(/\n+$/, "");
}
