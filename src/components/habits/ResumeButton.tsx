import type { ReactElement } from "react";
import { useOutboxLock } from "~/lib/connection.tsx";
import { localDate } from "~/lib/local-date.ts";
import type { Habit } from "../../../convex/habits.ts";
import { useDrafts } from "../drafts/drafts-context.ts";
import { BUTTON } from "../layout/ui.ts";

export function ResumeButton({ habit }: { habit: Habit }): ReactElement {
  const { outbox } = useDrafts();
  const lock = useOutboxLock();
  return (
    <button
      type="button"
      onClick={() => outbox.changeHabit(habit, { isStopped: false }, localDate(new Date()))}
      {...lock}
      className={BUTTON}
    >
      다시 시작
    </button>
  );
}
