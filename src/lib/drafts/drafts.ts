/** What this device keeps of one 사용자's edits until the server has them (ADR-0015, ADR-0026). */

import { createArrivingBlocks, type ArrivingBlocks } from "./arriving";
import { createLeftFiles, type LeftFiles } from "./left-files";
import { openOutbox, type Outbox } from "./outbox";
import type { DraftStorage } from "./storage";

export interface Drafts {
  userId: string;
  outbox: Outbox;
  leftFiles: LeftFiles;
  arriving: ArrivingBlocks;
  /**
   * Delete every edit of this 사용자 on this device, and every file not uploaded. Nothing is kept after,
   * unless deleting fails, which rejects.
   */
  discard(): Promise<void>;
}

export async function openDrafts(storage: DraftStorage, userId: string): Promise<Drafts> {
  const outbox = await openOutbox(storage, userId);
  return {
    userId,
    outbox,
    leftFiles: createLeftFiles(outbox.idOf),
    arriving: createArrivingBlocks(outbox.idOf),
    async discard() {
      outbox.stop();
      try {
        await outbox.idle();
        for (const [key] of await storage.list(userId)) await storage.remove(userId, key);
        for (const id of await storage.files.ids(userId)) await storage.files.remove(userId, id);
      } catch (error) {
        outbox.resume();
        throw error;
      }
    },
  };
}
