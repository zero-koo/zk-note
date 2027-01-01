import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { HabitList } from "~/components/habits/HabitList.tsx";
import { PAGE } from "~/components/layout/ui.ts";

export const Route = createFileRoute("/habits/")({
  component: HabitsPage,
});

function HabitsPage(): ReactElement {
  return (
    <main className={PAGE}>
      <HabitList />
    </main>
  );
}
