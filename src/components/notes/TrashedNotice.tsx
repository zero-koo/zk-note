import { useState, type ReactElement } from "react";
import type { Id } from "../../../convex/_generated/dataModel";
import { TRASH_RETENTION_MS } from "../../../convex/limits";
import { FOCUS_RING } from "../layout/ui";
import { daysLeft } from "../trash/days-left";
import { useRestoreNote, useTrashLock } from "./trash";

/** Says above a 노트 that it is in the 휴지통, and brings it back. */
export function TrashedNotice({
  noteId,
  isDailyNote,
  deletedAt,
  isOld,
}: {
  noteId: Id<"notes">;
  isDailyNote: boolean;
  deletedAt: number;
  /** This is what the device kept. */
  isOld: boolean;
}): ReactElement {
  const restore = useRestoreNote();
  const lock = useTrashLock(isOld);
  const [failed, setFailed] = useState(false);
  const days = daysLeft(deletedAt + TRASH_RETENTION_MS, Date.now());

  return (
    <div className="mb-[16px] flex items-center gap-[12px] rounded-lg border bg-sidebar px-[14px] py-[10px] text-[13px] text-muted">
      <div className="flex-1">
        <p>
          휴지통에 있는 {isDailyNote ? "데일리 노트" : "노트"}입니다.{" "}
          {days === 0 ? "곧" : `${days}일 뒤`} 완전히 지워집니다.
        </p>
        {failed && (
          <p role="alert" className="text-danger">
            복원하지 못했습니다. 다시 해 보세요.
          </p>
        )}
      </div>
      <button
        type="button"
        onClick={() => void restore(noteId).catch(() => setFailed(true))}
        {...lock}
        className={`touch-target h-[28px] shrink-0 rounded-md border border-border-strong px-[10px] text-[13px] text-foreground hover:bg-hover ${FOCUS_RING}`}
      >
        복원
      </button>
    </div>
  );
}
