/**
 * `/daily` opens today's 데일리 노트, creating it on the first visit of the
 * day (issue #8). The app lands here on entry (`/` redirects), and the 노트
 * itself is shown on the ordinary 노트 screen.
 *
 * A 노트 already in the list opens without asking the server, so it does
 * offline too, when none can be made (ADR-0026).
 */
import { useEffect, useState, type ReactElement } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { useOpenDaily } from "~/components/notes/use-open-daily";
import { NoteShape } from "~/components/editor/NoteShape";
import { Loading } from "~/components/layout/loading";
import { PAGE } from "~/components/layout/ui";
import { useConnection } from "~/lib/connection";
import { localDate } from "~/lib/local-date";
import { useQuery } from "~/lib/query-cache";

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
  const [failed, setFailed] = useState(false);
  const noteId = listed ?? made;
  // Without waiting for the list: asked for a day that has a 노트, the server answers with that one.
  const mustMake = noteId === null && isConfirmed;

  useEffect(() => {
    if (!mustMake) return;
    openDaily(today).then(setMade, () => setFailed(true));
  }, [mustMake, openDaily, today]);

  // Leaving /daily before there is a 노트 unmounts this, so the 사용자 is not pulled back.
  useEffect(() => {
    if (noteId !== null) void navigate({ to: "/notes/$noteId", params: { noteId }, replace: true });
  }, [noteId, navigate]);

  return (
    // As the 노트 it leads to will be, whose place this keeps.
    <main className={PAGE}>
      {failed ? (
        <p role="alert" className="text-danger">
          오늘의 데일리 노트를 열지 못했습니다.
        </p>
      ) : isOffline ? (
        <p className="text-muted">오늘의 데일리 노트는 연결되면 만듭니다.</p>
      ) : (
        <Loading>
          <NoteShape />
        </Loading>
      )}
    </main>
  );
}
