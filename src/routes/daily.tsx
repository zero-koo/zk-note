/**
 * `/daily` opens today's 데일리 노트, creating it on the first visit of the
 * day (issue #8). The app lands here on entry (`/` redirects), and the 노트
 * itself is shown on the ordinary 노트 screen.
 *
 * A 노트 already in the list opens without asking the server. Offline, one is
 * made on this device (ADR-0026).
 */

import { createFileRoute, useLocation, useNavigate } from "@tanstack/react-router";
import { type ReactElement, useEffect, useState } from "react";
import { NoteShape } from "~/components/editor/NoteShape.tsx";
import { Loading } from "~/components/layout/loading.tsx";
import { PAGE } from "~/components/layout/ui.ts";
import { useOpenDaily } from "~/components/notes/use-open-daily.ts";
import { useConnection } from "~/lib/connection.tsx";
import { localDate } from "~/lib/local-date.ts";
import { useQuery } from "~/lib/query-cache.tsx";
import { api } from "../../convex/_generated/api.js";
import type { Id } from "../../convex/_generated/dataModel.js";

export const Route = createFileRoute("/daily")({
  component: DailyPage,
});

export function DailyPage(): ReactElement {
  const openDaily = useOpenDaily();
  const navigate = useNavigate();
  const { isConfirmed, isOffline } = useConnection();
  const [today] = useState(() => localDate(new Date()));
  const listed = useQuery(api.dailyNotes.list)?.find(({ date }) => date === today)?._id;
  const [made, setMade] = useState<Id<"notes"> | null>(null);
  const noteId = listed ?? made;
  // Without waiting for the list: asked for a day that has a 노트, the server answers with that one.
  const mustMake = noteId === null && (isConfirmed || isOffline);

  useEffect(() => {
    if (!mustMake) {
      return;
    }
    void openDaily(today).then(setMade);
  }, [mustMake, openDaily, today]);

  // On the way to another screen the address is that one's already, and this one still shows.
  const isLeaving = useLocation({ select: ({ pathname }) => !pathname.startsWith("/daily") });
  useEffect(() => {
    if (noteId !== null && !isLeaving) {
      void navigate({ to: "/notes/$noteId", params: { noteId }, replace: true });
    }
  }, [noteId, isLeaving, navigate]);

  return (
    // As the 노트 it leads to will be, whose place this keeps.
    <main className={PAGE}>
      {/* Offline it is made at once. */}
      {!isOffline && (
        <Loading>
          <NoteShape />
        </Loading>
      )}
    </main>
  );
}
