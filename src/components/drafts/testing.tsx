import type { ReactElement, ReactNode } from "react";
import { type Drafts, openDrafts } from "~/lib/drafts/drafts.ts";
import type { MadeTable } from "~/lib/drafts/names.ts";
import type { SendEdit } from "~/lib/drafts/outbox.ts";
import { type DraftStorage, memoryDraftStorage } from "~/lib/drafts/storage.ts";
import type { Id } from "../../../convex/_generated/dataModel.js";
import { WithUnsentEdits } from "./DraftsProvider.tsx";
import { DraftsContext } from "./drafts-context.ts";

/** One 사용자's unsent edits, over `storage`. */
export const testDrafts = (storage: DraftStorage = memoryDraftStorage()): Promise<Drafts> => openDrafts(storage, "user");

/** The id `takingAll` gives what was made as `localId`. */
export const madeId = <Table extends MadeTable>(localId: Id<Table>) => `made-of-${localId.slice(6)}` as Id<Table>;

/** A server that takes every edit, but for what `answers` does instead. */
export const takingAll = (answers: Partial<SendEdit> = {}): SendEdit => ({
  body: async ({ base }) => ({ status: "saved", version: base.version + 1 }),
  title: async () => ({ status: "renamed" }),
  task: async () => ({ status: "applied", isInTrash: false }),
  detail: async () => ({ status: "saved", isInTrash: false }),
  newNote: async ({ noteId }) => ({ status: "made", noteId: madeId(noteId), without: [] }),
  newDay: async ({ noteId }) => madeId(noteId),
  newTask: async ({ taskId }) => ({ status: "made", taskId: madeId(taskId), without: [] }),
  upload: async () => "file1" as Id<"_storage">,
  newAttachment: async ({ attachmentId }) => ({ status: "made", attachmentId: madeId(attachmentId) }),
  onUploaded: () => {},
  move: async () => ({ status: "moved" }),
  noteProject: async () => ({ status: "put" }),
  trash: async () => ({ status: "moved" }),
  newHabit: async ({ habitId }) => madeId(habitId),
  habit: async () => null,
  habitCheck: async () => null,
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
