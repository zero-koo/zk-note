/**
 * The colors and 음영 a 사용자 gives text (ADR-0034), by name: what a name
 * looks like is globals.css's. In the editor they are marks. Stored they are
 * keys beside the marks (`DocNode.color`, `DocNode.highlight`), since an app
 * from before them empties a 노트 holding a mark it does not know.
 */

import { Mark, mergeAttributes } from "@tiptap/core";
import { type DocNode, knowingTones } from "../../../convex/noteDoc.ts";
import { PROJECT_COLORS } from "../../../convex/projectColors.ts";

export type Tone = "color" | "highlight";

/** The mark each is in the editor. */
export const TONE_MARK = { color: "textColor", highlight: "highlight" } as const satisfies Record<Tone, string>;
const TONES = Object.keys(TONE_MARK) as Tone[];
const TONE_MARKS: ReadonlySet<string> = new Set(Object.values(TONE_MARK));

function toneMark(tone: Tone, tag: string) {
  const attribute = `data-${tone}`;
  return Mark.create({
    name: TONE_MARK[tone],
    addAttributes: () => ({
      name: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute(attribute),
        renderHTML: ({ name }: Record<string, unknown>) => ({ [attribute]: String(name) }),
      },
    }),
    // Only ours: another page's <mark> says nothing of which color.
    parseHTML: () => PROJECT_COLORS.map((name) => ({ tag: `${tag}[${attribute}="${name}"]` })),
    renderHTML: ({ HTMLAttributes }) => [tag, mergeAttributes(HTMLAttributes), 0],
  });
}

export const TextColor = toneMark("color", "span");
export const Highlight = toneMark("highlight", "mark");

/** A stored node as the editor takes it. One already so stays as it is. */
export function fromStored(node: DocNode): DocNode {
  const { color, highlight, knowsTones: _, ...rest } = node;
  const names = { color, highlight };
  const marks = TONES.flatMap((tone) =>
    names[tone] === undefined ? [] : [{ type: TONE_MARK[tone], attrs: { name: names[tone] } }],
  );
  return {
    ...rest,
    ...(marks.length > 0 ? { marks: [...(node.marks ?? []), ...marks] } : {}),
    ...(node.content ? { content: node.content.map(fromStored) } : {}),
  };
}

/** An editor's blocks, a whole body or 상세, as they are stored. */
export const toStored = (blocks: DocNode[]): DocNode[] => knowingTones(blocks.map(tonesAsKeys));

/** `node` with its colors as keys, which a schema reads past. */
export function tonesAsKeys(node: DocNode): DocNode {
  const { marks, ...rest } = node;
  const kept = marks?.filter(({ type }) => !TONE_MARKS.has(type)) ?? [];
  const names = TONES.flatMap((tone) => {
    const mark = marks?.find(({ type }) => type === TONE_MARK[tone]);
    return mark ? [[tone, String(mark.attrs?.name)]] : [];
  });
  return {
    ...rest,
    ...(kept.length > 0 ? { marks: kept } : {}),
    ...Object.fromEntries(names),
    ...(node.content ? { content: node.content.map(tonesAsKeys) } : {}),
  };
}
