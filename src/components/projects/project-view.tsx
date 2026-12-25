/** What a 프로젝트's page shows: its 태스크, one way or another, or its 노트 (DESIGN.md 「프로젝트」). This device remembers it for each 프로젝트. */
import { useState, type ReactElement } from "react";
import { SEGMENTS, segmentLook } from "../layout/ui";
import { readStored, writeStored } from "../layout/use-stored-open";

/** In the order the control shows them. */
const VIEWS = [
  { key: "list", label: "목록" },
  { key: "board", label: "보드" },
  { key: "graph", label: "그래프" },
  { key: "notes", label: "노트" },
] as const;
export type ProjectView = (typeof VIEWS)[number]["key"];

export function useProjectView(projectId: string): [view: ProjectView, choose: (view: ProjectView) => void] {
  const storageKey = `zk-note.project.view.${projectId}`;
  const [view, setView] = useState(() => {
    const stored = readStored(storageKey);
    // One that another version of the app has and this one does not reads as none.
    return VIEWS.find(({ key }) => key === stored)?.key ?? "list";
  });
  const choose = (next: ProjectView) => {
    writeStored(storageKey, next);
    setView(next);
  };
  return [view, choose];
}

export function ViewSwitch({ view, onChoose }: { view: ProjectView; onChoose: (view: ProjectView) => void }): ReactElement {
  return (
    <div role="group" aria-label="보기" className={`shrink-0 ${SEGMENTS}`}>
      {VIEWS.map(({ key, label }) => (
        <button
          key={key}
          type="button"
          aria-pressed={view === key}
          onClick={() => onChoose(key)}
          className={segmentLook(view === key)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
