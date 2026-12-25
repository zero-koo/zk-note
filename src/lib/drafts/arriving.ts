/**
 * Blocks on their way to the end of a 노트 that an editor has open. Put into
 * the stored body past that editor, they would be written over by it, or make
 * a 충돌 사본 of what it holds. So the editor takes them in, when it can.
 */

import type { Id } from "../../../convex/_generated/dataModel.js";
import type { DocNode } from "../../../convex/noteDoc.ts";

interface Arriving {
  noteId: Id<"notes">;
  /** Asked for as they go in. Empty when they went in another way. */
  blocks: () => DocNode[];
  onTaken: () => void;
}

export interface ArrivingBlocks {
  /** `onTaken` is called once the blocks are in the editor. Returns what takes them back until then. */
  send: (arriving: Arriving) => () => void;
  /** Hands `put` the blocks for the 노트, oldest first. It puts them in before it returns. */
  take: (noteId: Id<"notes">, put: (blocks: DocNode[]) => void) => void;
  subscribe: (listener: () => void) => () => void;
}

/** @param idOf  The real id of what a local one stands for, as far as is known. */
export function createArrivingBlocks(idOf: (noteId: Id<"notes">) => Id<"notes">): ArrivingBlocks {
  const waiting = new Set<Arriving>();
  const listeners = new Set<() => void>();
  return {
    send(arriving) {
      waiting.add(arriving);
      for (const listener of listeners) {
        listener();
      }
      return () => waiting.delete(arriving);
    },
    take(noteId, put) {
      for (const arriving of [...waiting].filter((other) => idOf(other.noteId) === idOf(noteId))) {
        waiting.delete(arriving);
        const blocks = arriving.blocks();
        if (blocks.length === 0) {
          continue;
        }
        put(blocks);
        arriving.onTaken();
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
