/**
 * Puts blocks in other blocks, as one step that holds the structure and not
 * the text that stays. Replacing the blocks would hold what they said, and
 * undo would write that over what another device has written in them since.
 *
 * What the old and the new blocks have in common is kept: whole blocks, and
 * the content of lines. Undo and redo put in what is there by then. When the
 * structure around it has changed, or text that is not kept, they do nothing.
 */

import { Fragment, type Node as ProseMirrorNode, Slice } from "@tiptap/pm/model";
import { type Mappable, type MapResult, Step, StepMap, StepResult } from "@tiptap/pm/transform";
import { known } from "../known.ts";

interface Span {
  from: number;
  to: number;
}
/** What is kept: where it is in the document, and in the new blocks. */
interface Kept {
  at: Span;
  into: Span;
  /** The content of a line, so that both its ends are in it too. */
  isLine: boolean;
}

interface Reshape extends Span {
  blocks: Fragment;
  kept: readonly Kept[];
  /** Text that is not kept. It is written anew, so it must be as it was. */
  fixed: readonly Span[];
}

export class ReshapeStep extends Step {
  readonly from: number;
  readonly to: number;
  readonly blocks: Fragment;
  readonly kept: readonly Kept[];
  readonly fixed: readonly Span[];

  private constructor({ from, to, blocks, kept, fixed }: Reshape) {
    super();
    this.from = from;
    this.to = to;
    this.blocks = blocks;
    this.kept = kept;
    this.fixed = fixed;
  }

  /** Puts `blocks` in place of the whole blocks between `from` and `to`. */
  static between(doc: ProseMirrorNode, from: number, to: number, blocks: Fragment): ReshapeStep {
    const old = doc.slice(from, to).content;
    const kept = common(old, blocks).map((one) => ({ ...one, at: moved(one.at, from) }));
    return new ReshapeStep({ from, to, blocks, kept, fixed: fixedIn(old, from, kept) });
  }

  apply(doc: ProseMirrorNode): StepResult {
    const contents = this.kept.map(({ at }) => doc.slice(at.from, at.to).content);
    const blocks = filled(this.blocks, 0, this.kept, contents);
    try {
      for (const block of blocks.content) {
        block.check();
      }
    } catch {
      return StepResult.fail("What is kept no longer fits");
    }
    return StepResult.fromReplace(doc, this.from, this.to, new Slice(blocks, 0, 0));
  }

  getMap(): StepMap {
    const ranges: number[] = [];
    let [at, into] = [this.from, 0];
    for (const next of [...this.kept, { at: { from: this.to, to: this.to }, into: { from: this.blocks.size, to: 0 } }]) {
      const [size, newSize] = [next.at.from - at, next.into.from - into];
      if (size > 0 || newSize > 0) {
        ranges.push(at, size, newSize);
      }
      [at, into] = [next.at.to, next.into.to];
    }
    return ranges.length === 0 ? StepMap.empty : new ReshapeMap(ranges, this.kept, this.from);
  }

  invert(doc: ProseMirrorNode): ReshapeStep {
    const { from, to } = this;
    const old = doc.slice(from, to).content;
    // What is kept may have grown or shrunk since the blocks were made.
    let grown = 0;
    const kept = this.kept.map(({ at, into, isLine }) => {
      const start = from + into.from + grown;
      grown += at.to - at.from - (into.to - into.from);
      return { at: { from: start, to: start + at.to - at.from }, into: moved(at, -from), isLine };
    });
    const now = known(this.apply(doc).doc, "the document the step makes").slice(
      from,
      from + this.blocks.size + grown,
    ).content;
    return new ReshapeStep({ from, to: from + now.size, blocks: old, kept, fixed: fixedIn(now, from, kept) });
  }

  map(mapping: Mappable): ReshapeStep | null {
    const from = mapping.map(this.from, 1);
    const to = mapping.map(this.to, -1);
    // What is put in right beside what is kept goes with it.
    const kept = this.kept.map(({ at, ...rest }) => ({
      ...rest,
      at: { from: Math.max(from, mapping.map(at.from, -1)), to: Math.min(to, mapping.map(at.to, 1)) },
    }));
    const between = (step: Span, within: readonly Kept[]) =>
      [...within.map(({ at }) => at), { from: step.to, to: step.to }].map(
        (next, index) => next.from - (index === 0 ? step.from : within[index - 1].at.to),
      );
    const sizes = between(this, this.kept);
    if (kept.some(({ at }) => at.from > at.to) || between({ from, to }, kept).some((size, index) => size !== sizes[index])) {
      return null;
    }
    for (const span of this.fixed) {
      for (let pos = span.from; pos < span.to; pos++) {
        if (mapping.mapResult(pos, 1).deletedAfter) {
          return null;
        }
      }
    }
    const fixed = this.fixed.map((span) => ({ from: mapping.map(span.from, 1), to: mapping.map(span.to, -1) }));
    return new ReshapeStep({ from, to, blocks: this.blocks, kept, fixed });
  }

  toJSON(): object {
    return { stepType: "reshape", from: this.from, to: this.to, blocks: this.blocks.toJSON(), kept: this.kept };
  }
}

/** To a plain map, what is at either end of a line is deleted when what is around the line changes. */
class ReshapeMap extends StepMap {
  private readonly tokens: readonly number[];
  private readonly kept: readonly Kept[];
  private readonly start: number;
  private readonly isInverted: boolean;

  constructor(tokens: readonly number[], kept: readonly Kept[], start: number, isInverted = false) {
    super(tokens, isInverted);
    this.tokens = tokens;
    this.kept = kept;
    this.start = start;
    this.isInverted = isInverted;
  }

  map(pos: number, assoc = 1): number {
    return this.mapResult(pos, assoc).pos;
  }

  mapResult(pos: number, assoc = 1): MapResult {
    let grown = 0;
    for (const { at, into, isLine } of this.kept) {
      const now = { from: this.start + into.from + grown, to: this.start + into.from + grown + at.to - at.from };
      grown += at.to - at.from - (into.to - into.from);
      const [old, next] = this.isInverted ? [now, at] : [at, now];
      const isAfterStart = pos > old.from || (pos === old.from && (isLine || assoc > 0));
      const isBeforeEnd = pos < old.to || (pos === old.to && (isLine || assoc < 0));
      if (isAfterStart && isBeforeEnd) {
        return StepMap.empty.mapResult(pos + next.from - old.from, assoc);
      }
    }
    return super.mapResult(pos, assoc);
  }

  invert(): StepMap {
    return new ReshapeMap(this.tokens, this.kept, this.start, !this.isInverted);
  }
}

const moved = ({ from, to }: Span, by: number): Span => ({ from: from + by, to: to + by });

/** All blocks and what is in each line, in the order they begin. */
function* pieces(blocks: Fragment, start = 0): Generator<{ span: Span; content: ProseMirrorNode | Fragment }> {
  let at = start;
  for (const block of blocks.content) {
    if (!block.isInline) {
      yield { span: { from: at, to: at + block.nodeSize }, content: block };
    }
    if (block.isTextblock) {
      yield { span: { from: at + 1, to: at + block.nodeSize - 1 }, content: block.content };
    } else if (!block.isLeaf) {
      yield* pieces(block.content, at + 1);
    }
    at += block.nodeSize;
  }
}

const isSame = (a: ProseMirrorNode | Fragment, b: ProseMirrorNode | Fragment): boolean =>
  a instanceof Fragment ? b instanceof Fragment && a.eq(b) : !(b instanceof Fragment) && a.eq(b);

/** What is in both, in the same order. */
function common(old: Fragment, blocks: Fragment): Kept[] {
  const kept: Kept[] = [];
  const all = [...pieces(old)];
  for (const { span, content } of pieces(blocks)) {
    const last = kept.at(-1);
    if (last && span.from < last.into.to) {
      continue;
    }
    const found = all.find((piece) => piece.span.from >= (last?.at.to ?? 0) && isSame(piece.content, content));
    if (found) {
      kept.push({ at: found.span, into: span, isLine: content instanceof Fragment });
    }
  }
  return kept;
}

/** The lines between `kept`, which are where `start` puts them. */
function fixedIn(blocks: Fragment, start: number, kept: readonly Kept[]): Span[] {
  return [...pieces(blocks, start)]
    .filter(({ content, span }) => content instanceof Fragment && span.from < span.to)
    .map(({ span }) => span)
    .filter((span) => !kept.some(({ at }) => at.from <= span.from && span.to <= at.to));
}

/** The blocks with `contents` in place of what is kept in them. */
function filled(blocks: Fragment, start: number, kept: readonly Kept[], contents: readonly Fragment[]): Fragment {
  const filling = (from: number, to: number) => kept.findIndex(({ into }) => into.from <= from && to <= into.to);
  const nodes: ProseMirrorNode[] = [];
  let at = start;
  for (const block of blocks.content) {
    const end = at + block.nodeSize;
    const whole = filling(at, end);
    if (whole >= 0) {
      nodes.push(...contents[whole].content);
    } else {
      const line = block.isTextblock ? filling(at + 1, end - 1) : -1;
      if (line >= 0) {
        nodes.push(block.copy(contents[line]));
      } else {
        nodes.push(block.isTextblock || block.isLeaf ? block : block.copy(filled(block.content, at + 1, kept, contents)));
      }
    }
    at = end;
  }
  return Fragment.from(nodes);
}
