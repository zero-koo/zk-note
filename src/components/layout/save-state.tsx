/**
 * Where the shell shows whether the open 노트 is saved (DESIGN.md 「브레드크럼
 * 줄」). The shell gives the place and the 노트's editor fills it, since only
 * the editor knows whether it has a 노트 that takes edits.
 */
import { createContext, useContext, type ReactElement } from "react";
import { createPortal } from "react-dom";
import type { Id } from "../../../convex/_generated/dataModel";
import { useConnection } from "~/lib/connection";
import type { SaveStatus } from "~/lib/drafts/outbox";
import { useOutbox } from "../drafts/DraftsProvider";

export const SaveStateSlotContext = createContext<HTMLElement | null>(null);

const STATUS_LABEL: Record<SaveStatus, string> = {
  saved: "저장됨",
  pending: "저장 대기",
  saving: "저장 중…",
  error: "저장 실패 — 이 기기에 남겨 두고 다시 보냅니다",
  tooLarge: "저장 안 됨 — 노트가 너무 큽니다 (1MB 초과). 내용을 줄이면 다시 저장합니다",
};

const OFFLINE_LABEL = "이 기기에 저장됨 — 연결되면 보냅니다";

export function SaveState({ noteId }: { noteId: Id<"notes"> }): ReactElement | null {
  const slot = useContext(SaveStateSlotContext);
  const { isOffline } = useConnection();
  const status = useOutbox((outbox) => outbox.status(noteId));
  const isKept = useOutbox((outbox) => !outbox.hasFailedToKeep());
  if (slot === null) return null;
  return createPortal(
    <span role="status">
      {isOffline && isKept && status !== "saved" && status !== "tooLarge" ? OFFLINE_LABEL : STATUS_LABEL[status]}
    </span>,
    slot,
  );
}
