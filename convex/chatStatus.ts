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

/** What calling each MCP tool says the 봇 is doing. `reply_chat` says it itself. */
export const ACTIVITY_OF: Partial<Record<string, BotActivity>> = {
  read_chat: "thinking",
  find_notes: "finding_notes",
  read_note: "reading_note",
  create_note: "writing_note",
  append_note: "writing_note",
  edit_note: "writing_note",
  turn_note_lines_into_table: "writing_note",
  add_note_table_rows: "writing_note",
  undo_note_edit: "writing_note",
  find_tasks: "finding_tasks",
  list_projects: "finding_tasks",
  get_task: "reading_task",
  create_task: "writing_task",
  update_task: "writing_task",
  delete_task: "writing_task",
  comment_task: "writing_task",
  create_project: "writing_task",
  update_project: "writing_task",
};
