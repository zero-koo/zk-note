/** The 구글 일정 of the weeks on screen (ADR-0049), as last known, and the asking for them anew while they are. */

import { useMutation } from "convex/react";
import { useEffect, useMemo } from "react";
import { useConnection } from "~/lib/connection.tsx";
import { noop } from "~/lib/noop.ts";
import { useQuery } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import { eventsByDay } from "./google-events.ts";

/** A little longer than the server takes what it has for new (`FRESH_MS`): asked sooner it does nothing. */
const LOOK_EVERY_MS = 5 * 60 * 1000;

export function useGoogleEvents(grid: string[]) {
  const [from] = grid;
  const status = useQuery(api.googleCalendar.status, {});
  const connection = status?.connection ?? null;
  const page = useQuery(api.googleCalendar.page, connection ? { from } : "skip");
  // biome-ignore lint/correctness/useExhaustiveDependencies(grid): `from` stands for it, a fresh list each render.
  const events = useMemo(() => eventsByDay(connection && page ? page.events : [], grid), [connection, page, from]);
  const names = new Map(connection?.calendars.map(({ _id, name }) => [_id, name]));
  return { events, names, trouble: connection?.trouble ?? null, isCut: connection !== null && page?.isCut === true };
}

/** Has the server ask Google for the weeks from `from` while they are looked at, and again when the 사용자 is back. */
export function useLookAtGoogle(from: string): void {
  const status = useQuery(api.googleCalendar.status, {});
  const { isReachable } = useConnection();
  const look = useMutation(api.googleCalendar.look);
  const connection = status?.connection;
  const canLook =
    isReachable &&
    status?.isAvailable === true &&
    connection !== undefined &&
    connection !== null &&
    connection.trouble !== "lost";
  // One more ticked has to be fetched.
  const shown = connection?.calendars.flatMap(({ _id, isShown }) => (isShown ? [_id] : [])).join();
  useEffect(() => {
    if (!canLook) {
      return;
    }
    const lookAgain = () => {
      if (document.visibilityState === "visible") {
        void look({ from }).catch(noop);
      }
    };
    lookAgain();
    const timer = setInterval(lookAgain, LOOK_EVERY_MS);
    document.addEventListener("visibilitychange", lookAgain);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", lookAgain);
    };
  }, [canLook, from, shown, look]);
}
