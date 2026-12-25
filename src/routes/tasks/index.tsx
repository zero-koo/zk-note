import { createFileRoute } from "@tanstack/react-router";
import { type ReactElement, useEffect, useState } from "react";
import { TaskList } from "~/components/tasks/TaskList.tsx";

export const Route = createFileRoute("/tasks/")({
  // What a 마감 알림 opens (ADR-0048). The service worker writes this address too.
  validateSearch: ({ due }: Record<string, unknown>): { due?: "byToday" } => (due === "byToday" ? { due } : {}),
  component: TasksPage,
});

function TasksPage(): ReactElement {
  const { due } = Route.useSearch();
  const navigate = Route.useNavigate();
  const [asked, setAsked] = useState({ due, times: 0 });
  // Taken out of the address, so that the next 알림 asks anew and a reload does not.
  useEffect(() => {
    if (due === undefined) {
      return;
    }
    setAsked(({ times }) => ({ due, times: times + 1 }));
    void navigate({ search: {}, replace: true });
  }, [due, navigate]);
  return (
    <main className="mx-auto max-w-[calc(var(--editor-measure)+96px)] px-[48px] pt-[48px] pb-[120px] mobile:px-[20px] mobile:pt-[24px] mobile:pb-[40px]">
      <TaskList key={asked.times} startsWith={asked.due} />
    </main>
  );
}
