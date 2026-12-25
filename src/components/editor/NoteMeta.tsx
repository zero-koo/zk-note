/** The line under a 노트's title (DESIGN.md 「에디터 본문」). */
import type { ReactElement } from "react";
import { SaidAs } from "~/components/layout/SaidAs.tsx";
import { useConnection } from "~/lib/connection.tsx";
import { localDate } from "~/lib/local-date.ts";
import { useQuery } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Doc } from "../../../convex/_generated/dataModel.js";
import { isClosed } from "../../../convex/taskStatus.ts";
import { NoteProject } from "../projects/NoteProject.tsx";
import { absoluteTime, clock, dayOf } from "../tasks/timeline.ts";

export function NoteMeta({ note }: { note: Doc<"notes"> }): ReactElement {
  // What the right panel counts too, and as this device kept it while offline.
  const tasks = useQuery(api.tasks.forNote, { noteId: note._id });
  const projects = useQuery(api.projects.list, {});
  const { isOffline } = useConnection();
  // Its place alone until all of it is known: the count would push the time aside.
  if ((tasks === undefined || projects === undefined) && !isOffline) {
    return <div className="mt-[6px] h-[20px]" />;
  }
  const closed = tasks?.filter((task) => isClosed(task.status)).length;
  return (
    <div className="mt-[6px] flex flex-wrap items-center gap-x-[12px] gap-y-[4px] text-[13px] leading-normal text-muted tabular-nums">
      {note.isDailyNote ? <span className="rounded-sm bg-code-bg px-[8px] py-px text-[12px]">데일리 노트</span> : null}
      {!note.isDailyNote && note.deletedAt === undefined && projects && <NoteProject note={note} projects={projects} />}
      {tasks !== undefined && tasks !== null && tasks.length > 0 && (
        <SaidAs label={`태스크 ${tasks.length}개 중 ${closed}개 완료`}>
          태스크 {closed}/{tasks.length} 완료
        </SaidAs>
      )}
      <time dateTime={new Date(note.updatedAt).toISOString()} title={absoluteTime(note.updatedAt)}>
        수정 {editedLabel(note.updatedAt, Date.now())}
      </time>
    </div>
  );
}

/** The time today, and the day alone before that. */
function editedLabel(at: number, now: number): string {
  return localDate(new Date(at)) === localDate(new Date(now)) ? clock(at) : dayOf(at, now);
}
