import { createFileRoute } from "@tanstack/react-router";
import { TrashList } from "~/components/tasks/TrashList.tsx";

export const Route = createFileRoute("/tasks/trash")({
  component: TrashList,
});
