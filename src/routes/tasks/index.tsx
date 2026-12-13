import type { ReactElement } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { TaskList } from "~/components/tasks/TaskList";

export const Route = createFileRoute("/tasks/")({
  component: TasksPage,
});

function TasksPage(): ReactElement {
  return (
    <main className="mx-auto max-w-[720px] p-8">
      <h1 className="mb-4 text-2xl font-bold">태스크</h1>
      <TaskList />
    </main>
  );
}
