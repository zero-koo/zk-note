import type { ReactElement } from "react";
import { useQueryResult } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import { TrashScreen } from "../trash/TrashScreen.tsx";
import { StatusBox } from "./status-menu.tsx";
import { useTaskTrash } from "./trash.ts";

export function TrashList(): ReactElement {
  const { value: tasks, isFromDevice } = useQueryResult(api.tasks.trashed, {});
  const { restore } = useTaskTrash();
  const items = tasks?.map(({ _id, title, status, deletedAt, purgeAt }) => ({
    id: _id,
    title,
    deletedAt,
    purgeAt,
    icon: <StatusBox status={status} />,
  }));
  return (
    <TrashScreen
      of="tasks"
      items={items}
      restore={(taskId) => {
        const task = tasks?.find(({ _id }) => _id === taskId);
        if (task) {
          restore(task);
        }
      }}
      isOld={isFromDevice}
    />
  );
}
