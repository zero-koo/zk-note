/**
 * `/daily` opens today's 데일리 노트, creating it on the first visit of the
 * day (issue #8). The app lands here on entry (`/` redirects), and the 노트
 * itself is shown on the ordinary 노트 screen.
 */
import { useEffect, useState, type ReactElement } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { localDate } from "~/lib/local-date";

export const Route = createFileRoute("/daily")({
  component: DailyPage,
});

export function DailyPage(): ReactElement {
  const openDaily = useMutation(api.dailyNotes.open);
  const navigate = useNavigate();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    // Leaving /daily before the answer arrives must not pull the 사용자 back.
    let left = false;
    openDaily({ date: localDate(new Date()) }).then(
      (noteId) => {
        if (!left) void navigate({ to: "/notes/$noteId", params: { noteId }, replace: true });
      },
      () => {
        if (!left) setFailed(true);
      },
    );
    return () => {
      left = true;
    };
  }, [openDaily, navigate]);

  return (
    <main className="mx-auto max-w-[720px] p-8">
      {failed ? (
        <p role="alert" className="text-danger">
          오늘의 데일리 노트를 열지 못했습니다.
        </p>
      ) : (
        <p className="text-muted">오늘의 데일리 노트를 여는 중…</p>
      )}
    </main>
  );
}
