import type { SendEdit } from "../outbox.ts";

const never = () => new Promise<never>(() => {});

/** A server whose answers never come, to be told what it does answer. */
export const UNANSWERING: SendEdit = {
  ...{ body: never, title: never, task: never, detail: never },
  ...{ newNote: never, newDay: never, newTask: never, move: never, noteProject: never, trash: never },
  ...{ upload: never, newAttachment: never },
  ...{ newHabit: never, habit: never, habitCheck: never },
  onUploaded: () => {},
  onCopied: () => {},
};
