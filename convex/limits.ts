// convex/limits.ts
//
// Read caps for list queries. Convex guidelines require every query to return
// a bounded collection — an unbounded `.collect()` grows with the 소유자's data
// until it trips the transaction read limit, and the failure arrives late, on
// the account with the most data.
//
// These are caps, not pagination: they keep the failure mode "you see the
// newest N" instead of "the query throws for heavy users".

/** Newest-N cap for 노트 · 태스크 lists, and how many 폴더 are read, oldest first. The sidebar's 노트 have `NOTE_LIST_LIMIT`, and the whole 태스크 list `OPEN_TASK_LIMIT` too. */
export const LIST_LIMIT = 200;

/**
 * How many 노트 `tree.get` answers, the last made. The sidebar shows them all,
 * and with no connection they are all there is to find one in, so it is far
 * past real use, and the sidebar says when it is reached. At 2000 the sidebar
 * holds up the page for over half a second as the app opens.
 */
export const NOTE_LIST_LIMIT = 1000;

/** How many 노트 the 노트 그래프 has, 데일리 노트 among them. */
export const GRAPH_NOTE_LIMIT = 2000;

/**
 * How many open 태스크 `tasks.list` answers. A 태스크 missing from it reads as
 * closed or gone, so it is far past real use, and the 태스크 screen says when
 * it is reached. Raising it takes a look at what one query may read (16 MiB):
 * 1000 open 태스크 and 200 closed ones of 4.5 KB each are 5.4 MB.
 */
export const OPEN_TASK_LIMIT = 1000;

/**
 * How many changed 태스크 one `taskChanges.since` answers, and how many one
 * transaction tells of one by one. Past it every app reads its 태스크 anew,
 * which is no more than those changes would be, and the transaction stays
 * within the index reads it is allowed.
 */
export const TASK_CHANGE_LIMIT = 100;

/**
 * How many times a day an open app, or a tab, reads all its 태스크 as soon as it has to: at
 * first, and after changes too many to tell of one by one. Each after them
 * waits, twice as long as the one before. Whatever would have it read them over
 * and over would use up the month's Database I/O (ADR-0059).
 */
export const TASK_REREAD_LIMIT = 4;

/** How many 노트 titles one call answers: the 태스크 screen asks for those of every 태스크 it lists. */
export const LINK_TARGET_LIMIT = 2000;

/** How many 태스크 due within the weeks a 캘린더 shows, closed ones among them. */
export const CALENDAR_TASK_LIMIT = 1000;

/** How many 노트 and 프로젝트 the 즐겨찾기 hold. */
export const FAVORITE_LIMIT = 200;

/** How many 습관 the 소유자 may have, those 그만둔 too. Times seven it is the most 체크 a 데일리 노트 reads. */
export const HABIT_LIMIT = 100;

/** How long a 습관's name may be. */
export const HABIT_NAME_MAX = 100;

/** How many times the 횟수 of one 습관 may change, and how many times it may be 그만둔: both sit in its document. */
export const HABIT_HISTORY_LIMIT = 200;

/** How many days of one 습관's 체크 a query answers: a quarter of a year. */
export const HABIT_RECORD_DAYS = 92;

/** How many 템플릿 the 소유자 may have. All are read at once, bodies too, so this times `TEMPLATE_MAX_BYTES` is what one query reads. */
export const TEMPLATE_LIMIT = 50;

/** The largest 템플릿, in UTF-8 bytes of its document. */
export const TEMPLATE_MAX_BYTES = 50_000;

/** How many checkboxes a 템플릿 may have. Each is a 태스크 made in the transaction that opens a day. */
export const TEMPLATE_CHECKBOX_LIMIT = 100;

/** How many browsers of a 소유자 are told what is due. Past this the first turned on is no longer. */
export const REMINDER_DEVICE_LIMIT = 20;

/** Search returns fewer: past this, relevance beats completeness. */
export const SEARCH_LIMIT = 50;

/** Rows per group (노트 · 태스크) in the ⌘K palette. */
export const PALETTE_LIMIT = 8;

/** A picker is read at a glance; more rows than this is a list, not a choice. */
export const LINK_PICKER_LIMIT = 10;

/**
 * How many direct children (하위 폴더 + 노트 together, each counted on its
 * own) a 폴더 may have and still be deleted in one transaction. Deleting lifts
 * every child to the parent (ADR-0010), so all of them are written in the same
 * mutation; past this the delete is refused rather than half-done.
 */
export const FOLDER_CHILD_LIMIT = 1000;

/**
 * How deep the 폴더 chain is walked when checking a move for cycles. Far past
 * any real tree; it only exists so a corrupted parent loop cannot spin.
 */
export const FOLDER_DEPTH_LIMIT = 100;

/**
 * How many 태스크 a 노트 may have and still be deleted in one transaction.
 * Its 태스크 are kept and unlinked in the same mutation (ADR-0012); past
 * this the delete is refused rather than half-done.
 */
export const NOTE_TASK_LIMIT = 1000;

/**
 * How many 태스크 of a 프로젝트 its page shows, and how many it may have and
 * still be deleted in one transaction, 하위 태스크 going with them counted
 * (ADR-0022). Past this the delete is refused rather than half-done.
 */
export const PROJECT_TASK_LIMIT = 1000;

/** How many 노트, in the 휴지통 or not, a 프로젝트 may have and still be deleted in one transaction. */
export const PROJECT_NOTE_LIMIT = 1000;

/** How many 선행 작업 or links one 태스크 may hold (issue #71). */
export const TASK_REF_LIMIT = 50;

/** How many 태스크 the app has the 소유자 pick and change at once (tasksTogether.ts). */
export const TOGETHER_LIMIT = 200;

/** How many 완료 조건 one 태스크 may hold: they sit in its document (ADR-0023). */
export const CRITERIA_LIMIT = 100;

/**
 * How deep the 상위 태스크 chain is walked when checking a new parent for
 * cycles. Like `FOLDER_DEPTH_LIMIT`, it only stops a corrupted loop spinning.
 */
export const TASK_DEPTH_LIMIT = 100;

/** How long a 태스크 (ADR-0017) or a 노트 (ADR-0029) stays in the 휴지통 before it is purged. */
export const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * How many 노트 or 태스크 of the 휴지통 the 소유자 is asked about, and has
 * deleted for good, at once. All are read to be counted: 1000 태스크 of 4.5 KB
 * are 4.5 of the 16 MiB one query may read.
 */
export const PURGE_LIMIT = 1000;

/** How long the 지난 기록 keeps a body after it was replaced (ADR-0052). */
export const NOTE_VERSION_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** How many of a 노트's 지난 기록 its list has. One every ten minutes, that is over 160 hours of writing in 30 days. */
export const NOTE_VERSION_LIMIT = 1000;

/**
 * How many pairs of 노트 and 태그 one query reads. The app gets all of them at
 * once, to show any 태그 offline, and says when it is reached. Each may read a
 * 노트 of its own, and a function may make 4,096 such reads.
 */
export const TAG_PAIR_LIMIT = 4000;

/** The newest 말 of a 대화 its screen shows. */
export const CHAT_MESSAGE_LIMIT = 200;

/** How long one 말 may be. `CHAT_MESSAGE_LIMIT` of them fit in what one query may read. */
export const CHAT_TEXT_MAX = 20_000;
