import type { ReactElement, ReactNode } from "react";
import { createDraftBook, memoryDraftStorage, type DraftBook } from "~/lib/drafts/book";
import { DraftsContext } from "./DraftsProvider";

/** A render wrapper giving the tree a fresh in-memory draft book. */
export function draftsWrapper(book: DraftBook = createDraftBook(memoryDraftStorage(), "user")) {
  return function DraftsWrapper({ children }: { children: ReactNode }): ReactElement {
    return <DraftsContext.Provider value={book}>{children}</DraftsContext.Provider>;
  };
}
