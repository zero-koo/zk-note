import type { ReactElement, ReactNode } from "react";
import { createDraftBook, memoryDraftStorage, type DraftStorage } from "~/lib/drafts/book";
import { openDrafts, type Drafts } from "~/lib/drafts/drafts";
import { DraftsContext } from "./DraftsProvider";

/** One 사용자's unsent edits, over `storage`. */
export const testDrafts = (storage: DraftStorage = memoryDraftStorage()): Promise<Drafts> => openDrafts(storage, "user");

const none = await testDrafts();

/** A render wrapper giving the tree these unsent edits, or room for 태스크 of its own and none of 노트. */
export function draftsWrapper(
  drafts: Drafts = { ...none, tasks: createDraftBook(memoryDraftStorage(), "user") },
) {
  return function DraftsWrapper({ children }: { children: ReactNode }): ReactElement {
    return <DraftsContext.Provider value={drafts}>{children}</DraftsContext.Provider>;
  };
}
