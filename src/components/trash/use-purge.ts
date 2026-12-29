/** Deleting for good what the 사용자 was shown of a 휴지통 and said yes to (ADR-0060). */

import { useConvex, useMutation } from "convex/react";
import { useEffect, useRef, useState } from "react";
import { type EditLockProps, useConnection, useEditLock } from "~/lib/connection.tsx";
import { api } from "../../../convex/_generated/api.js";
import { LIST_LIMIT } from "../../../convex/limits.ts";
import type { Seen } from "../../../convex/trash.ts";
import { useOutbox } from "../drafts/drafts-context.ts";

export type TrashOf = "notes" | "tasks";

/** What the 사용자 is asked about. */
export type Asked =
  /** What is there is being counted. */
  | { what: "counting" }
  | { what: "one"; title: string; seen: Seen[] }
  /** `isCut`: there is more than can be asked about at once. */
  | { what: "all"; seen: Seen[]; isCut: boolean };

type Progress =
  | { at: "rest" }
  | { at: "sending" }
  /** The server has some left to delete, and goes on by itself. */
  | { at: "going"; seen: Seen[] }
  | { at: "done"; purged: number; kept: number }
  /** What the server went on with by itself is off the list. It does not say how much of it was gone or restored before. */
  | { at: "finished" }
  | { at: "stalled" }
  | { at: "failed" };

/**
 * With nothing gone from the list for this long, the server is not going on.
 * Long, as the longest deleted go first, and past `LIST_LIMIT` those are not listed.
 */
const STALLED_MS = 120_000;

export interface Purge {
  /** The question on the screen. */
  asked: Asked | null;
  progress: Progress;
  /** Something is being deleted: nothing else is asked about until that is over. */
  isBusy: boolean;
  lock: EditLockProps;
  /** Whether the server has it in the 휴지통 yet, so that it can be asked to delete it. */
  isSent: (id: string) => boolean;
  askAll: () => void;
  askOne: (item: Seen & { title: string }) => void;
  close: () => void;
  confirm: () => void;
}

/** @param listed  What the screen lists, undefined while loading. */
export function usePurge(of: TrashOf, listed: Seen[] | undefined, isOld: boolean): Purge {
  const convex = useConvex();
  const send = useMutation(api.trash.purge);
  const { isOffline } = useConnection();
  // An edit can wait for the connection. This cannot be taken back, and would be done hours after it was asked for.
  const lock = useEditLock(isOld || isOffline);
  const { trashes } = useOutbox((outbox) => outbox.unsent());
  const [asked, setAsked] = useState<Asked | null>(null);
  const [progress, setProgress] = useState<Progress>({ at: "rest" });
  const isSent = (id: string) => !trashes.has(id);
  /** The count the question waits for. One it no longer does says nothing when it comes. */
  const counting = useRef<object>(null);

  const ask = (next: Asked | null) => {
    counting.current = null;
    setProgress({ at: "rest" });
    setAsked(next);
  };
  const askAll = () => {
    const sent = (seen: Seen[]) => seen.filter(({ id }) => isSent(id)).map(({ id, deletedAt }) => ({ id, deletedAt }));
    if (listed === undefined) {
      return;
    }
    // One restored here and not sent yet has left the list, which had room for no more.
    if (listed.length + trashes.size < LIST_LIMIT) {
      ask({ what: "all", seen: sent(listed), isCut: false });
      return;
    }
    ask({ what: "counting" });
    const count = {};
    counting.current = count;
    // Asked once and not subscribed to: the answer is what the 사용자 says yes to, and must not change under them.
    void convex.query(api.trash.contents, { of }).then(
      ({ seen, isCut }) => {
        if (counting.current === count) {
          ask({ what: "all", seen: sent(seen), isCut });
        }
      },
      () => {
        if (counting.current === count) {
          ask(null);
          setProgress({ at: "failed" });
        }
      },
    );
  };

  const confirm = () => {
    if (asked === null || asked.what === "counting") {
      return;
    }
    const { seen } = asked;
    setProgress({ at: "sending" });
    void send({ seen }).then(
      ({ purged, left }) => {
        setProgress(left > 0 ? { at: "going", seen } : { at: "done", purged, kept: seen.length - purged });
        setAsked(null);
      },
      () => setProgress({ at: "failed" }),
    );
  };

  const remaining = progress.at === "going" ? countOf(progress.seen, listed) : null;
  useEffect(() => {
    if (remaining === null) {
      return;
    }
    if (remaining === 0) {
      setProgress({ at: "finished" });
      return;
    }
    const timer = setTimeout(() => setProgress({ at: "stalled" }), STALLED_MS);
    return () => clearTimeout(timer);
  }, [remaining]);

  return {
    ...{ asked, progress, lock, isSent, askAll, confirm },
    isBusy: progress.at === "sending" || progress.at === "going",
    askOne: ({ id, deletedAt, title }) => ask({ what: "one", title, seen: [{ id, deletedAt }] }),
    close: () => {
      counting.current = null;
      setAsked(null);
    },
  };
}

/** How many of `seen` are still listed as they were. */
function countOf(seen: Seen[], listed: Seen[] = seen): number {
  const times = new Map(seen.map(({ id, deletedAt }) => [id, deletedAt]));
  return listed.filter(({ id, deletedAt }) => times.get(id) === deletedAt).length;
}
