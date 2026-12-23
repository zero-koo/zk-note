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
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { useConnection } from "~/lib/connection";
import { localDate } from "~/lib/local-date";
import { useQuery } from "~/lib/query-cache";

export const Route = createFileRoute("/daily")({
  component: DailyPage,
});

export function DailyPage(): ReactElement {
  const openDaily = useMutation(api.dailyNotes.open);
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
    openDaily({ date: today }).then(setMade, () => setFailed(true));
  }, [mustMake, openDaily, today]);

  // Leaving /daily before there is a 노트 unmounts this, so the 사용자 is not pulled back.
  useEffect(() => {
    if (noteId !== null) void navigate({ to: "/notes/$noteId", params: { noteId }, replace: true });
  }, [noteId, navigate]);

  return (
    <main className="mx-auto max-w-[720px] p-8">
      {failed ? (
        <p role="alert" className="text-danger">
          오늘의 데일리 노트를 열지 못했습니다.
        </p>
      ) : (
        <p className="text-muted">
          {isOffline ? "오늘의 데일리 노트는 연결되면 만듭니다." : "오늘의 데일리 노트를 여는 중…"}
        </p>
      )}
    </main>
  );
}
