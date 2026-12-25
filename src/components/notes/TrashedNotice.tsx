import type { ReactElement } from "react";
import { useOutboxLock } from "~/lib/connection.tsx";
import type { Doc } from "../../../convex/_generated/dataModel.js";
import { TRASH_RETENTION_MS } from "../../../convex/limits.ts";
import { FOCUS_RING } from "../layout/ui.ts";
import { daysLeft } from "../trash/days-left.ts";
import { useNoteTrash } from "./trash.ts";

/** Says above a 노트 that it is in the 휴지통, and brings it back. */
export function TrashedNotice({
  note,
  deletedAt,
  isOld,
}: {
  note: Doc<"notes">;
  deletedAt: number;
  /** This is what the device kept. */
  isOld: boolean;
}): ReactElement {
  const { restore } = useNoteTrash();
  const lock = useOutboxLock(isOld);
  const days = daysLeft(deletedAt + TRASH_RETENTION_MS, Date.now());

  return (
    <div className="mb-[16px] flex items-center gap-[12px] rounded-lg border bg-sidebar px-[14px] py-[10px] text-[13px] text-muted">
      <div className="flex-1">
        <p>
          휴지통에 있는 {note.isDailyNote ? "데일리 노트" : "노트"}입니다. {days === 0 ? "곧" : `${days}일 뒤`} 완전히
          지워집니다.
        </p>
      </div>
      <button
        type="button"
        onClick={() => restore(note)}
        {...lock}
        className={`touch-target h-[28px] shrink-0 rounded-md border border-border-strong px-[10px] text-[13px] text-foreground hover:bg-hover ${FOCUS_RING}`}
      >
        복원
      </button>
    </div>
  );
}
