/**
 * What the 태스크 vocabulary of `convex/taskStatus.ts` is called on screen
 * (ADR-0018). Each table is keyed by the whole vocabulary, so a value added
 * there fails the typecheck here until it has a name.
 */
import {
  STATUSES,
  TASK_KINDS,
  type ClosedReason,
  type Status,
  type TaskKind,
} from "../../../convex/taskStatus";

export const STATUS_LABEL: Record<Status, string> = {
  draft: "초안",
  todo: "할 일",
  in_progress: "진행 중",
  in_review: "리뷰 중",
  done: "완료",
  canceled: "안 하기로 함",
};

/** Why a `canceled` 태스크 was closed, as its row and page say it. */
export const CANCELED_REASON_LABEL: Record<ClosedReason, string> = {
  not_planned: STATUS_LABEL.canceled,
  duplicate: "중복",
};

/** A 태스크's 번호 in its 프로젝트. The server gives it, so one made just now has none yet. */
export const taskNumber = ({ number }: { number?: number }): string => (number === undefined ? "#–" : `#${number}`);

export const KIND_LABEL: Record<TaskKind, string> = {
  feature: "기능",
  bug: "버그",
  docs: "문서",
  research: "조사",
  prototype: "프로토타입",
};

/** In the order a status menu lists them. */
export const STATUS_OPTIONS = STATUSES.map((key) => ({ key, label: STATUS_LABEL[key] }));

export const KIND_OPTIONS = TASK_KINDS.map((key) => ({ key, label: KIND_LABEL[key] }));
