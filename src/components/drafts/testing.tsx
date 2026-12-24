import type { ReactElement, ReactNode } from "react";
import { openDrafts, type Drafts } from "~/lib/drafts/drafts";
import type { SendEdit } from "~/lib/drafts/outbox";
import { memoryDraftStorage, type DraftStorage } from "~/lib/drafts/storage";
import { DraftsContext, WithUnsentEdits } from "./DraftsProvider";

/** One 사용자's unsent edits, over `storage`. */
export const testDrafts = (storage: DraftStorage = memoryDraftStorage()): Promise<Drafts> => openDrafts(storage, "user");

/** A server that takes every edit, but for what `answers` does instead. */
export const takingAll = (answers: Partial<SendEdit> = {}): SendEdit => ({
  body: async ({ base }) => ({ status: "saved", version: base.version + 1 }),
  title: async () => ({ status: "renamed" }),
  task: async () => ({ status: "applied", isInTrash: false }),
  detail: async () => ({ status: "saved", isInTrash: false }),
  onCopied: () => {},
  ...answers,
});

const none = await testDrafts();

/** A render wrapper giving the tree these unsent edits. Without any, it is for a test that makes none. */
export function draftsWrapper(drafts: Drafts = none) {
  return function DraftsWrapper({ children }: { children: ReactNode }): ReactElement {
    return (
      <DraftsContext.Provider value={drafts}>
        <WithUnsentEdits>{children}</WithUnsentEdits>
      </DraftsContext.Provider>
    );
  };
}
