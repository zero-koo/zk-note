import type { ReactElement } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { TaskPage } from "~/components/tasks/TaskPage";

export const Route = createFileRoute("/tasks/$taskId")({
  component: TaskScreen,
});

function TaskScreen(): ReactElement {
  const { taskId } = Route.useParams();
  return (
    <main className="mx-auto max-w-[calc(var(--editor-measure)+96px)] px-[48px] pt-[32px] pb-[120px] mobile:px-[20px] mobile:pt-[16px] mobile:pb-[40px]">
      <TaskPage key={taskId} taskId={taskId} />
    </main>
  );
}
