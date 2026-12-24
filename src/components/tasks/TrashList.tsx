import type { ReactElement } from "react";
import { api } from "../../../convex/_generated/api";
import { useEditLock } from "~/lib/connection";
import { useQueryResult } from "~/lib/query-cache";
import { TrashScreen } from "../trash/TrashScreen";
import { StatusBox } from "./StatusMenu";
import { useRestoreTask } from "./trash";

export function TrashList(): ReactElement {
  const { value: tasks, isFromDevice } = useQueryResult(api.tasks.trashed, {});
  const items = tasks?.map(({ _id, title, status, purgeAt }) => ({
    id: _id,
    title,
    purgeAt,
    icon: <StatusBox status={status} />,
  }));
  return <TrashScreen what="태스크" items={items} restore={useRestoreTask()} lock={useEditLock(isFromDevice)} />;
}
