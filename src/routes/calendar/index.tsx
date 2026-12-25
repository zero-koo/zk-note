import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { CalendarMonth } from "~/components/calendar/CalendarMonth.tsx";
import { isDate } from "~/components/calendar/month.ts";

export const Route = createFileRoute("/calendar/")({
  validateSearch: (search: Record<string, unknown>): { d?: string } => (isDate(search.d) ? { d: search.d } : {}),
  component: CalendarPage,
});

function CalendarPage(): ReactElement {
  return (
    <main className="@container/month flex min-h-full flex-col px-[32px] pt-[24px] pb-[32px] mobile:px-[12px] mobile:pt-[16px] mobile:pb-[24px]">
      <CalendarMonth />
    </main>
  );
}
