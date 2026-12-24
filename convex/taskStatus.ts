// convex/taskStatus.ts
//
// The 태스크 vocabulary (issue #71): statuses, closed reasons and kinds, each
// as a const tuple and the Convex validator built from it. The schema, the
// backend functions and `src/` all read it from here.

import { v } from "convex/values";

/** In the order a status menu lists them. */
export const STATUSES = ["draft", "todo", "in_progress", "in_review", "done", "canceled"] as const;
export type Status = (typeof STATUSES)[number];
export const statusValidator = v.union(...STATUSES.map((status) => v.literal(status)));

export const CLOSED_STATUSES = ["done", "canceled"] as const satisfies readonly Status[];
export type ClosedStatus = (typeof CLOSED_STATUSES)[number];

/** Closed means a checkbox for the 태스크 is checked (ADR-0012). */
export function isClosed(status: Status): status is ClosedStatus {
  return (CLOSED_STATUSES as readonly Status[]).includes(status);
}

export const OPEN_STATUSES = STATUSES.filter((status) => !isClosed(status));

/** Why a `canceled` 태스크 was closed. Every `canceled` 태스크 has one. */
export const CLOSED_REASONS = ["not_planned", "duplicate"] as const;
export type ClosedReason = (typeof CLOSED_REASONS)[number];
export const closedReasonValidator = v.union(...CLOSED_REASONS.map((reason) => v.literal(reason)));

export const TASK_KINDS = ["feature", "bug", "docs", "research", "prototype"] as const;
export type TaskKind = (typeof TASK_KINDS)[number];
export const taskKindValidator = v.union(...TASK_KINDS.map((kind) => v.literal(kind)));
