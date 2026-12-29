/** Deleting for good what the 사용자 was shown of a 휴지통 and said yes to (ADR-0060). */

import { useConvex, useMutation } from "convex/react";
import { useCallback, useEffect, useState } from "react";
import { type EditLockProps, useConnection, useEditLock } from "~/lib/connection.tsx";
import { api } from "../../../convex/_generated/api.js";
import { LIST_LIMIT } from "../../../convex/limits.ts";
import type { Seen } from "../../../convex/trash.ts";
import { useOutbox } from "../drafts/drafts-context.ts";

export type TrashOf = "notes" | "tasks";

/** What the 사용자 is asked about. */
export type Asked =
  | { what: "one"; title: string; seen: Seen[] }
  /** `isCut`: there is more than can be asked about at once. */
  | { what: "all"; seen: Seen[]; isCut: boolean };

type Progress =
  | { at: "rest" }
  | { at: "sending" }
  /** The server has some left to delete, and goes on by itself. */
  | { at: "going"; seen: Seen[] }
  | { at: "done"; purged: number | null; kept: number }
  | { at: "stalled" }
  | { at: "failed" };

/** With nothing gone from the list for this long, the server is not going on. */
const STALLED_MS = 30_000;

export interface Purge {
  /** The question on the screen; `null` for none, "counting" while what is there is counted. */
  asked: Asked | "counting" | null;
  progress: Progress;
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
  const [asked, setAsked] = useState<Purge["asked"]>(null);
  const [progress, setProgress] = useState<Progress>({ at: "rest" });
  const isSent = useCallback((id: string) => !trashes.has(id), [trashes]);

  const ask = (next: Purge["asked"]) => {
    setProgress({ at: "rest" });
    setAsked(next);
  };
  const askAll = () => {
    const sent = (seen: Seen[]) => seen.filter(({ id }) => isSent(id)).map(({ id, deletedAt }) => ({ id, deletedAt }));
    if (listed === undefined) {
      return;
    }
    if (listed.length < LIST_LIMIT) {
      ask({ what: "all", seen: sent(listed), isCut: false });
      return;
    }
    ask("counting");
    // Asked once and not subscribed to: the answer is what the 사용자 says yes to, and must not change under them.
    void convex.query(api.trash.contents, { of }).then(
      ({ seen, isCut }) => setAsked((now) => (now === "counting" ? { what: "all", seen: sent(seen), isCut } : now)),
      () => {
        setAsked((now) => (now === "counting" ? null : now));
        setProgress({ at: "failed" });
      },
    );
  };

  const confirm = () => {
    if (asked === null || asked === "counting") {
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
      setProgress({ at: "done", purged: null, kept: 0 });
      return;
    }
    const timer = setTimeout(() => setProgress({ at: "stalled" }), STALLED_MS);
    return () => clearTimeout(timer);
  }, [remaining]);

  return {
    ...{ asked, progress, lock, isSent, askAll, confirm },
    askOne: ({ id, deletedAt, title }) => ask({ what: "one", title, seen: [{ id, deletedAt }] }),
    close: () => setAsked(null),
  };
}

/** How many of `seen` are still listed as they were. */
function countOf(seen: Seen[], listed: Seen[] = seen): number {
  const times = new Map(seen.map(({ id, deletedAt }) => [id, deletedAt]));
  return listed.filter(({ id, deletedAt }) => times.get(id) === deletedAt).length;
}
