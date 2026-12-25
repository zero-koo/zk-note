import type { ReactElement } from "react";
import { useQueryResult } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import { TrashScreen } from "../trash/TrashScreen.tsx";
import { StatusBox } from "./status-menu.tsx";
import { useTaskTrash } from "./trash.ts";

export function TrashList(): ReactElement {
  const { value: tasks, isFromDevice } = useQueryResult(api.tasks.trashed, {});
  const { restore } = useTaskTrash();
  const items = tasks?.map(({ _id, title, status, purgeAt }) => ({
    id: _id,
    title,
    purgeAt,
    icon: <StatusBox status={status} />,
  }));
  return (
    <TrashScreen
      what="태스크"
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
