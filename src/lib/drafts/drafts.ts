/** What this device keeps of one 사용자's edits until the server has them (ADR-0015, ADR-0026). */

import { openDraftBook, type DraftBook, type DraftStorage } from "./book";
import { openOutbox, type Outbox } from "./outbox";

export interface Drafts {
  tasks: DraftBook;
  notes: Outbox;
  hasUnsent(): boolean;
  /** Resolves once every write made so far is on disk. */
  idle(): Promise<void>;
  /**
   * Delete every edit of this 사용자 on this device. Nothing is kept after,
   * unless deleting fails, which rejects.
   */
  discard(): Promise<void>;
}

export async function openDrafts(storage: DraftStorage, userId: string): Promise<Drafts> {
  const [tasks, notes] = await Promise.all([openDraftBook(storage, userId), openOutbox(storage, userId)]);
  const idle = async () => {
    await Promise.all([tasks.idle(), notes.idle()]);
  };
  return {
    tasks,
    notes,
    hasUnsent: () => tasks.hasUnsent() || notes.hasUnsent(),
    idle,
    async discard() {
      tasks.stop();
      notes.stop();
      try {
        await idle();
        for (const [key] of await storage.list(userId)) await storage.remove(userId, key);
      } catch (error) {
        tasks.resume();
        notes.resume();
        throw error;
      }
    },
  };
}
