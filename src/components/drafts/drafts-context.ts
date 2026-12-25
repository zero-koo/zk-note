/** Reads the unsent edits a <DraftsProvider> opened. */

import { createContext, useContext, useSyncExternalStore } from "react";
import type { Drafts } from "~/lib/drafts/drafts.ts";
import type { DetailEdit } from "~/lib/drafts/edits.ts";
import type { Outbox } from "~/lib/drafts/outbox.ts";

export const DraftsContext = createContext<Drafts | null>(null);

export function useDrafts(): Drafts {
  const drafts = useContext(DraftsContext);
  if (drafts === null) {
    throw new Error("useDrafts() needs a <DraftsProvider>.");
  }
  return drafts;
}

/** What `select` reads of the unsent edits, kept up to date. It must return the same value until that changes. */
export function useOutbox<T>(select: (outbox: Outbox) => T): T {
  const { outbox } = useDrafts();
  const read = () => select(outbox);
  return useSyncExternalStore(outbox.subscribe, read, read);
}

/**
 * The details not yet answered for, as last rendered, and a function that
 * finds the one to show in place of the detail of a rendered 태스크. It asks
 * the outbox first, which may have been given one since the render. One the
 * outbox has let go of since, answered, still counts: the rendered 태스크 is
 * from before the answer and does not have it.
 */
export function useUnsentDetails(): [ReadonlyMap<string, DetailEdit>, (taskId: string) => DetailEdit | undefined] {
  const { outbox } = useDrafts();
  const rendered = useOutbox((current) => current.details());
  return [rendered, (taskId) => outbox.details().get(outbox.idOf(taskId)) ?? rendered.get(taskId)];
}
