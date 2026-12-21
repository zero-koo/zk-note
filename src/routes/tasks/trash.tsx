import type { ReactElement } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { TrashList } from "~/components/tasks/TrashList";

export const Route = createFileRoute("/tasks/trash")({
  component: TrashPage,
});

function TrashPage(): ReactElement {
  return (
    <main className="mx-auto max-w-[calc(var(--editor-measure)+96px)] px-[48px] pt-[48px] pb-[120px] mobile:px-[20px] mobile:pt-[24px] mobile:pb-[40px]">
      <TrashList />
    </main>
  );
}
