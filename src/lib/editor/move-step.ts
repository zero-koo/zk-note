/**
 * Takes the blocks between two positions out and puts them in at a third, as
 * one step. A deletion and an insertion would be two, and undo carries each
 * past what another device changed since on its own: with one of them dropped,
 * the text would be gone or there twice. This one moves what is there now or
 * nothing at all. It holds no text, so undoing it takes back no edit made to
 * the text since.
 */

import { type Node as ProseMirrorNode, Slice } from "@tiptap/pm/model";
import { type Mappable, type MapResult, Step, StepMap, StepResult } from "@tiptap/pm/transform";

export class MoveStep extends Step {
  readonly from: number;
  readonly end: number;
  readonly to: number;

  /** @param to  Outside `from`..`end`, all three counted before the move. */
  constructor(from: number, end: number, to: number) {
    super();
    this.from = from;
    this.end = end;
    this.to = to;
  }

  private get size(): number {
    return this.end - this.from;
  }

  /** Where the moved blocks begin after it. */
  get landed(): number {
    return this.to > this.end ? this.to - this.size : this.to;
  }

  apply(doc: ProseMirrorNode): StepResult {
    const { from, end, to, size } = this;
    const slice = doc.slice(from, end);
    if (slice.openStart || slice.openEnd) {
      return StepResult.fail("Only whole blocks can be moved");
    }
    const put = StepResult.fromReplace(doc, to, to, slice);
    if (!put.doc) {
      return put;
    }
    const shift = to <= from ? size : 0;
    return StepResult.fromReplace(put.doc, from + shift, end + shift, Slice.empty);
  }

  getMap(): StepMap {
    return new MoveMap(this);
  }

  invert(): MoveStep {
    const { from, end, to, size, landed } = this;
    return new MoveStep(landed, landed + size, to <= from ? end : from);
  }

  map(mapping: Mappable): MoveStep | null {
    const from = mapping.mapResult(this.from, 1);
    const end = mapping.mapResult(this.end, -1);
    const to = mapping.mapResult(this.to, -1);
    if (from.deletedAcross || end.deletedAcross || to.deletedAcross || from.pos >= end.pos) {
      return null;
    }
    if (to.pos > from.pos && to.pos < end.pos) {
      return null;
    }
    return new MoveStep(from.pos, end.pos, to.pos);
  }

  toJSON(): object {
    return { stepType: "move", from: this.from, end: this.end, to: this.to };
  }
}

/**
 * Positions in the moved blocks go along with them. To a plain map they are
 * deleted, and with them where the text typed there before is to be undone,
 * and the place of a file being uploaded.
 */
class MoveMap extends StepMap {
  private readonly step: MoveStep;

  constructor(step: MoveStep) {
    const { from, end, to } = step;
    const size = end - from;
    super(to <= from ? [to, 0, size, from, size, 0] : [from, size, 0, to, 0, size]);
    this.step = step;
  }

  map(pos: number, assoc = 1): number {
    return this.mapResult(pos, assoc).pos;
  }

  mapResult(pos: number, assoc = 1): MapResult {
    const { from, end, landed } = this.step;
    const isMoved = (pos > from && pos < end) || (pos === from && assoc > 0) || (pos === end && assoc < 0);
    return isMoved ? StepMap.empty.mapResult(pos + landed - from, assoc) : super.mapResult(pos, assoc);
  }

  invert(): StepMap {
    return new MoveMap(this.step.invert());
  }
}
