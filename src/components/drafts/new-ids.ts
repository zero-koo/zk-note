/**
 * What is made here has a local id until the server gives it a real one
 * (src/lib/drafts/names.ts). Screens take either: queries and the outbox know
 * both. These are for where the two must be told to be the same.
 */

import { useLocation, useNavigate, useParams } from "@tanstack/react-router";
import { useContext, useEffect, useMemo } from "react";
import { isLocalId, keyOf, nameOf } from "~/lib/drafts/names.ts";
import type { Outbox } from "~/lib/drafts/outbox.ts";
import { OverlayContext } from "~/lib/query-cache.tsx";

export function useNewIds() {
  const { names } = useContext(OverlayContext);
  return useMemo(
    () => ({
      /** The real id of what `id` stands for, if it is known by now. */
      idOf: <T extends string>(id: T): T => nameOf(names, id),
      /** A React key for it, the same before and after. */
      keyOf: (id: string) => keyOf(names, id),
    }),
    [names],
  );
}

/**
 * Resolves to the real id of what `id` stands for, or after `ms` to whatever
 * it goes by then. Rejects once that is given up.
 */
export function whenNamed<T extends string>(outbox: Outbox, id: T, ms?: number): Promise<T> {
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = () => {
      unsubscribe();
      clearTimeout(timer);
      if (outbox.isGivenUp(id)) {
        reject(new Error("given up before it was made"));
      } else {
        resolve(outbox.idOf(id));
      }
    };
    const isSettled = () => !isLocalId(outbox.idOf(id)) || outbox.isGivenUp(id);
    const unsubscribe = outbox.subscribe(() => isSettled() && done());
    if (isSettled()) {
      done();
    } else if (ms !== undefined) {
      timer = setTimeout(done, ms);
    }
  });
}

/** Puts the real id in the address once what is on screen has one. The screen itself stays as it is. */
export function FollowNames(): null {
  const navigate = useNavigate();
  const { idOf } = useNewIds();
  const { noteId, taskId, habitId } = useParams({ strict: false }) as Partial<
    Record<"noteId" | "taskId" | "habitId", string>
  >;
  const id = noteId ?? taskId ?? habitId;
  const realId = id && idOf(id);
  // On the way to another screen the address is that one's already, and this one still shows.
  const isLeaving = useLocation({ select: ({ pathname }) => pathname.split("/").at(-1) !== id });
  useEffect(() => {
    if (!realId || realId === id || isLeaving) {
      return;
    }
    const stay = {
      search: true,
      hash: true,
      state: true,
      replace: true,
      resetScroll: false,
      hashScrollIntoView: false,
    } as const;
    if (noteId) {
      void navigate({ to: "/notes/$noteId", params: { noteId: realId }, ...stay });
    } else if (habitId) {
      void navigate({ to: "/habits/$habitId", params: { habitId: realId }, ...stay });
    } else {
      void navigate({ to: "/tasks/$taskId", params: { taskId: realId }, ...stay });
    }
  }, [navigate, id, realId, noteId, habitId, isLeaving]);
  return null;
}
