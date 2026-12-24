/** Moving a 노트 to the 휴지통 and back (ADR-0029). */
import { useMutation } from "convex/react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { SLOW_MS, useConnection, useEditLock } from "~/lib/connection";
import type { Outbox } from "~/lib/drafts/outbox";
import { useDrafts } from "../drafts/DraftsProvider";

/**
 * `useEditLock`, and locked too whenever the server is out of reach. A 노트
 * that goes, or comes back, hours after it was asked for is a surprise (zk-note#20).
 */
export function useTrashLock(isOld = false): ReturnType<typeof useEditLock> {
  const { isOffline } = useConnection();
  return useEditLock(isOld || isOffline);
}

/** Rejects when the 노트 was not moved. */
export function useTrashNote(): (noteId: Id<"notes">) => Promise<void> {
  const { outbox } = useDrafts();
  const assertReachable = useAssertReachable();
  const trash = useMutation(api.notes.trash);
  return async (noteId) => {
    assertReachable();
    await untilSent(outbox, noteId);
    await trash({ noteId });
  };
}

/** Rejects when the 노트 was not brought back. */
export function useRestoreNote(): (noteId: Id<"notes">) => Promise<void> {
  const assertReachable = useAssertReachable();
  const restore = useMutation(api.notes.restore);
  return async (noteId) => {
    assertReachable();
    await restore({ noteId });
  };
}

/** The lock comes a while after the connection is lost. Convex would hold a mutation made before it until then. */
export function useAssertReachable(): () => void {
  const { isReachable } = useConnection();
  return () => {
    if (!isReachable) throw new Error("The server is out of reach");
  };
}

/**
 * What was just typed goes with the 노트. Arriving after it, it would go into
 * a 충돌 사본, and one the server does not take would be left on this device.
 */
function untilSent(outbox: Outbox, noteId: Id<"notes">): Promise<void> {
  outbox.flush(noteId);
  return new Promise((resolve, reject) => {
    const check = () => {
      if (outbox.status(noteId) !== "saved") return;
      stop();
      resolve();
    };
    const unsubscribe = outbox.subscribe(check);
    const timer = setTimeout(() => {
      stop();
      reject(new Error("The edits of the note have not been sent"));
    }, SLOW_MS);
    const stop = () => {
      unsubscribe();
      clearTimeout(timer);
    };
    check();
  });
}
