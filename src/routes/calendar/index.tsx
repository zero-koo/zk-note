import type { ReactElement } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { CalendarMonth } from "~/components/calendar/CalendarMonth";
import { isDate } from "~/components/calendar/month";

export const Route = createFileRoute("/calendar/")({
  validateSearch: (search: Record<string, unknown>): { d?: string } =>
    isDate(search.d) ? { d: search.d } : {},
  component: CalendarPage,
});

function CalendarPage(): ReactElement {
  return (
    <main className="mx-auto max-w-[960px] px-[32px] pt-[32px] pb-[80px] mobile:px-[12px] mobile:pt-[16px] mobile:pb-[24px]">
      <CalendarMonth />
    </main>
  );
}
