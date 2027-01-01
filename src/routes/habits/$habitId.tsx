import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { useNewIds } from "~/components/drafts/new-ids.ts";
import { HabitPage } from "~/components/habits/HabitPage.tsx";
import { PAGE } from "~/components/layout/ui.ts";

export const Route = createFileRoute("/habits/$habitId")({
  component: HabitScreen,
});

function HabitScreen(): ReactElement {
  const { habitId } = Route.useParams();
  const { keyOf } = useNewIds();
  return (
    <main className={PAGE}>
      <HabitPage key={keyOf(habitId)} habitId={habitId} />
    </main>
  );
}
