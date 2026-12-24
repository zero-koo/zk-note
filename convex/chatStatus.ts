// convex/chatStatus.ts
//
// How it goes with the 봇 (ADR-0028): why a call did not reach it, and what
// it is doing while the 소유자 waits. The app words each one.

import { v, type Infer } from "convex/values";

export const callFailureValidator = v.union(
  // The deployment names no webhook, or one that cannot be signed for.
  v.literal("not_connected"),
  // Nothing answered, or it answered that it is broken.
  v.literal("unreachable"),
  // It answered, and will not start the 봇.
  v.literal("refused"),
);
export type CallFailure = Infer<typeof callFailureValidator>;

/** The 봇 mostly answers within a minute or two. Longer than this without a sign of it says something is off. */
export const BOT_SILENT_MS = 3 * 60_000;

/** Never which 노트 or 태스크: only what kind of work. */
export const botActivityValidator = v.union(
  v.literal("thinking"),
  v.literal("finding_notes"),
  v.literal("reading_note"),
  v.literal("writing_note"),
  v.literal("finding_tasks"),
  v.literal("reading_task"),
  v.literal("writing_task"),
);
export type BotActivity = Infer<typeof botActivityValidator>;
