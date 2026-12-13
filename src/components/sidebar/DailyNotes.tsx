/**
 * The 데일리 노트 section of the sidebar (issue #8): a way back to today, and
 * every past day that has a 데일리 노트. 데일리 노트 stay out of the 폴더
 * tree (convex/tree.ts), so this list is where a past day is found again.
 */
import type { ReactElement } from "react";
import { useQuery } from "convex/react";
import { Link, useParams } from "@tanstack/react-router";
import { api } from "../../../convex/_generated/api";

export function DailyNotes(): ReactElement {
  const days = useQuery(api.dailyNotes.list);
  const { noteId: activeNoteId } = useParams({ strict: false }) as {
    noteId?: string;
  };

  return (
    <nav aria-label="데일리 노트" className="flex flex-col text-sm">
      <div className="flex items-center justify-between px-3 py-2">
        <span className="font-semibold">데일리 노트</span>
        <Link to="/daily" className="rounded px-1.5 text-muted hover:bg-surface-muted">
          오늘
        </Link>
      </div>
      {days === undefined ? (
        <p className="px-3 pb-2 text-muted">불러오는 중…</p>
      ) : (
        <ul aria-label="날짜별 데일리 노트" className="max-h-48 overflow-auto px-1 pb-2">
          {days.map((day) => {
            const active = day._id === activeNoteId;
            return (
              <li key={day._id}>
                <Link
                  to="/notes/$noteId"
                  params={{ noteId: day._id }}
                  aria-current={active ? "page" : undefined}
                  className={`block rounded px-2 py-0.5 hover:bg-surface-muted ${
                    active ? "bg-accent-subtle" : ""
                  }`}
                >
                  {day.date}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </nav>
  );
}
