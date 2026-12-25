/**
 * Where the shell shows whether the open 노트 is saved (DESIGN.md 「브레드크럼
 * 줄」). The shell gives the place and the 노트's editor fills it, since only
 * the editor knows whether it has a 노트 that takes edits.
 */
import { createContext, type ReactElement, type ReactNode, useContext } from "react";
import { createPortal } from "react-dom";
import { useConnection } from "~/lib/connection.tsx";
import type { SaveStatus } from "~/lib/drafts/outbox.ts";
import type { Id } from "../../../convex/_generated/dataModel.js";
import { useOutbox } from "../drafts/drafts-context.ts";

export const SaveStateSlotContext = createContext<HTMLElement | null>(null);

const STATUS_LABEL: Record<SaveStatus, string> = {
  saved: "저장됨",
  pending: "저장 대기",
  saving: "저장 중…",
  error: "저장 실패 — 이 기기에 남겨 두고 다시 보냅니다",
  tooLarge: "저장 안 됨 — 글이 너무 큽니다 (1MB 초과). 내용을 줄이면 다시 저장합니다",
};

const OFFLINE_LABEL = "이 기기에 저장됨 — 연결되면 보냅니다";

interface SaveStateProps {
  noteId: Id<"notes">;
  /** The 태스크 its body shows. */
  taskIds: readonly string[];
  /** Something typed on their checkboxes is not in the outbox yet. */
  isTaskTextWaiting: boolean;
}

export function SaveState({ noteId, taskIds, isTaskTextWaiting }: SaveStateProps): ReactElement | null {
  const { isOffline } = useConnection();
  const status = useOutbox((outbox) => outbox.status(noteId, taskIds));
  const isKept = useOutbox((outbox) => !outbox.hasFailedToKeep());
  const isKeptHere = isOffline && isKept && status !== "saved" && status !== "tooLarge";
  let label = STATUS_LABEL[status];
  if (isTaskTextWaiting && (isKeptHere || status === "saved")) {
    label = STATUS_LABEL.pending;
  } else if (isKeptHere) {
    label = OFFLINE_LABEL;
  }
  return <SaveStateText>{label}</SaveStateText>;
}

export function SaveStateText({ children }: { children: ReactNode }): ReactElement | null {
  const slot = useContext(SaveStateSlotContext);
  return slot && createPortal(<span role="status">{children}</span>, slot);
}
