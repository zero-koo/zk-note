/**
 * What is made here has a local id until the server gives it a real one
 * (src/lib/drafts/names.ts). Screens take either: queries and the outbox know
 * both. These are for where the two must be told to be the same.
 */

import { useCallback, useContext, useEffect, useMemo } from "react";
import { useNavigate, useParams } from "@tanstack/react-router";
import { isLocalId, keyOf, nameOf } from "~/lib/drafts/names";
import type { Outbox } from "~/lib/drafts/outbox";
import { useConnection } from "~/lib/connection";
import { OverlayContext } from "~/lib/query-cache";
import { useDrafts } from "./DraftsProvider";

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

/** Resolves to the real id of what `id` stands for, or after `ms` to whatever it goes by then. */
export function whenNamed<T extends string>(outbox: Outbox, id: T, ms?: number): Promise<T> {
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = () => {
      unsubscribe();
      clearTimeout(timer);
      resolve(outbox.idOf(id));
    };
    const unsubscribe = outbox.subscribe(() => !isLocalId(outbox.idOf(id)) && done());
    if (!isLocalId(outbox.idOf(id))) done();
    else if (ms !== undefined) timer = setTimeout(done, ms);
  });
}

/** A server that is there answers sooner. */
const ANSWER_MS = 1_000;

/** The id to open what was just made by. With the server there it is the real one, so that the address does not change. */
export function useIdToOpen(): <T extends string>(id: T) => Promise<T> {
  const { outbox } = useDrafts();
  const { isReachable } = useConnection();
  return useCallback(
    (id) => (isReachable ? whenNamed(outbox, id, ANSWER_MS) : Promise.resolve(outbox.idOf(id))),
    [outbox, isReachable],
  );
}

/** Puts the real id in the address once what is on screen has one. The screen itself stays as it is. */
export function FollowNames(): null {
  const navigate = useNavigate();
  const { idOf } = useNewIds();
  const { noteId, taskId } = useParams({ strict: false }) as { noteId?: string; taskId?: string };
  const id = noteId ?? taskId;
  const realId = id && idOf(id);
  useEffect(() => {
    if (!realId || realId === id) return;
    const stay = {
      search: true,
      hash: true,
      state: true,
      replace: true,
      resetScroll: false,
      hashScrollIntoView: false,
    } as const;
    if (noteId) void navigate({ to: "/notes/$noteId", params: { noteId: realId }, ...stay });
    else void navigate({ to: "/tasks/$taskId", params: { taskId: realId }, ...stay });
  }, [navigate, id, realId, noteId]);
  return null;
}
