// convex/schema.ts
//
// A 노트's body is one ProseMirror JSON document in `noteBodies`, apart from
// the 노트's metadata in `notes` (ADR-0014).

import { authTables } from "@convex-dev/auth/server";
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { agentNoteChangeValidator } from "./agentNoteChange.ts";
import { editResult } from "./appliedEdits.ts";
import { botActivityValidator, callFailureValidator } from "./chatStatus.ts";
import { criterionValidator } from "./criterion.ts";
import { googleEventValidator } from "./googleEvent.ts";
import { googleAnswerValidator, googleStateValidator } from "./googleState.ts";
import { habitValues } from "./habit.ts";
import { imageSizeValidator } from "./imageSize.ts";
import { bodyAuthorValidator } from "./keptVersions.ts";
import { projectColorValidator } from "./projectColors.ts";
import { retagFields } from "./tagText.ts";
import { repeatValidator } from "./taskRepeat.ts";
import { closedReasonValidator, statusValidator, taskKindValidator } from "./taskStatus.ts";
import { tokenScopeValidator } from "./tokenHash.ts";

export default defineSchema({
  // Convex Auth owns the session/account/refresh-token/verifier tables
  // (ADR-0007). They are spread in verbatim — the library queries them by the
  // index names it defines, so editing them here breaks sign-in.
  ...authTables,

  // `users` is the one auth table we extend, so it is inlined rather than
  // taken from the spread above (which the key below overrides). The fields up
  // to `isAnonymous` are Convex Auth's own definition copied verbatim, along
  // with both of its indexes — the library writes and queries them.
  //
  // The 사용자 is now identified by this document's `_id`, which is what
  // `getAuthUserId()` returns. The old `tokenIdentifier` column and its
  // `by_token` index are gone: Convex Auth's `authAccounts` table holds the
  // Google `sub`, and owner resolution no longer looks an identity up by hand.
  // `avatarUrl` is now `image` because that is the field Convex Auth fills in
  // from the OAuth profile (ADR-0007).
  users: defineTable({
    name: v.optional(v.string()),
    image: v.optional(v.string()),
    email: v.optional(v.string()),
    emailVerificationTime: v.optional(v.number()),
    phone: v.optional(v.string()),
    phoneVerificationTime: v.optional(v.number()),
    isAnonymous: v.optional(v.boolean()),
    // Ours. Optional, because Convex Auth creates the record on first sign-in
    // and knows nothing about it.
    settings: v.optional(
      v.object({
        theme: v.union(v.literal("light"), v.literal("dark"), v.literal("system")),
        // Never written: the 템플릿 of the 데일리 노트 is in `noteTemplates` (ADR-0046).
        dailyNoteTemplate: v.optional(v.string()),
      }),
    ),
  })
    .index("email", ["email"])
    .index("phone", ["phone"]),

  folders: defineTable({
    userId: v.id("users"),
    name: v.string(),
    parentId: v.optional(v.id("folders")), // null = root
    sortOrder: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_parent", ["userId", "parentId"]),

  notes: defineTable({
    userId: v.id("users"),
    title: v.string(),
    folderId: v.optional(v.id("folders")),
    // The 프로젝트 it is in (noteProjects.ts). Never set on a 데일리 노트.
    projectId: v.optional(v.id("projects")),
    // The 태그 in the body, derived from it on every save (ADR-0038).
    tags: v.array(v.string()),
    // The 소유자's 노트 the body links to, derived from the body on every
    // save. Used for backlinks.
    linkedNoteIds: v.array(v.id("notes")),
    isDailyNote: v.boolean(),
    dailyNoteDate: v.optional(v.string()), // YYYY-MM-DD (Daily Notes only)
    // Set on a 노트 made by a request that may come again, which then finds this
    // one rather than making another. On a 충돌 사본 it is the `saveKey` of the
    // save, or an agent's undo, it was made for (ADR-0014); on a 노트 an agent
    // made, the hash of what it asked (ADR-0030).
    saveKey: v.optional(v.string()),
    updatedAt: v.number(),
    // Set while the 노트 is in the 휴지통 (ADR-0029). Purged a while after.
    deletedAt: v.optional(v.number()),
  })
    .index("by_user", ["userId"])
    .index("by_folder", ["userId", "deletedAt", "folderId"])
    .index("by_project_and_updated", ["projectId", "deletedAt", "updatedAt"])
    // One 노트 per date, in the 휴지통 or not.
    .index("by_daily_date", ["userId", "isDailyNote", "dailyNoteDate"])
    .index("by_deleted_and_daily_date", ["userId", "deletedAt", "isDailyNote", "dailyNoteDate"])
    .index("by_updated", ["userId", "deletedAt", "updatedAt"])
    .index("by_deleted_at", ["deletedAt"])
    // An id-less 노트 link is tied to the one 노트 with exactly its title (ADR-0011).
    .index("by_title", ["userId", "deletedAt", "title"])
    .index("by_save_key", ["userId", "saveKey"])
    // The 노트 link picker finds link targets by title (ADR-0011).
    .searchIndex("search_titles", {
      searchField: "title",
      filterFields: ["userId", "deletedAt"],
    }),

  // One per 노트 (ADR-0014). Kept off `notes` so lists and the 폴더 tree
  // never read body bytes.
  noteBodies: defineTable({
    userId: v.id("users"),
    noteId: v.id("notes"),
    // ProseMirror JSON as a string: as an object a three-level list with
    // bold text already passes Convex's nesting limit of 16.
    doc: v.string(),
    // Rises by one on every save. A save names the version it started from
    // and is refused when that is no longer the current one.
    version: v.number(),
    // Derived from `doc` on save: what body search matches.
    text: v.string(),
    // The `saveKey` of the save that wrote `doc`. A 충돌 사본 written by
    // any other key has been edited since, and is not written over.
    saveKey: v.optional(v.string()),
    // When `doc` was saved, and by whom if not by the 소유자 in the app (ADR-0052). Absent from before.
    savedAt: v.optional(v.number()),
    by: v.optional(bodyAuthorValidator),
    // The most characters `doc` had since one was last kept: how much was cut goes by it.
    longest: v.optional(v.number()),
    // While nobody but agents has changed `doc` since a new 데일리 노트 started from the 템플릿 (ADR-0046): the `updatedAt` its 태스크 were made with.
    templateAt: v.optional(v.number()),
    // The latest renames of 태그 in it, oldest first (ADR-0038). Each is a
    // version of its own, `version`. A late save put under one takes the place
    // before it, and `version` moves up; `made` is what it was at first.
    retags: v.optional(v.array(v.object({ version: v.number(), made: v.number(), ...retagFields }))),
    // The 노트's own `deletedAt`, written with it, for the search to filter by.
    deletedAt: v.optional(v.number()),
  })
    .index("by_note", ["noteId"])
    .searchIndex("search_text", {
      searchField: "text",
      filterFields: ["userId", "deletedAt"],
    }),

  // The 지난 기록 (ADR-0052): one per body of a 노트 that was replaced and kept
  // (keptVersions.ts), as `noteBodies` had it. Purged a while after by
  // `_creationTime`, which is when it was replaced.
  noteVersions: defineTable({
    userId: v.id("users"),
    noteId: v.id("notes"),
    bodyId: v.id("noteVersionBodies"),
    version: v.number(),
    savedAt: v.number(),
    length: v.number(), // characters of its `text`
    by: v.optional(bodyAuthorValidator),
  }).index("by_note", ["noteId"]),

  // Apart from `noteVersions`, so the list of them reads no body bytes.
  noteVersionBodies: defineTable({ doc: v.string() }),

  // One per edit sent by key, with its answer (appliedEdits.ts). Purged a
  // while after by `_creationTime`.
  appliedEdits: defineTable({
    userId: v.id("users"),
    key: v.string(),
    result: editResult,
  }).index("by_key", ["userId", "key"]),

  // One per change an agent made to a 노트's body, with the body it replaced
  // (agentEdits.ts, ADR-0030). Purged a while after by `_creationTime`.
  agentEdits: defineTable({
    userId: v.id("users"),
    noteId: v.id("notes"),
    // The version the change made.
    version: v.number(),
    // The version the first of the agents' changes in a row was made on: every
    // version after it up to this one is an agent's.
    runBaseVersion: v.number(),
    doc: v.string(),
    author: v.string(), // the API 토큰's name, as in `taskEvents`
    // SHA-256 of what was asked, to tell a request sent again.
    requestHash: v.string(),
    // Set on an undo: the version made by the change it took back.
    undoes: v.optional(v.number()),
    // Set where what agents added was put around what the 소유자 wrote on this
    // earlier version (agentAdditions.ts). `doc` is what they wrote.
    mergedSince: v.optional(v.number()),
  }).index("by_note_and_version", ["noteId", "version"]),

  // One per change an agent made to a 노트 other than to its body, with what
  // it was before (agentNoteChange.ts, ADR-0040). Purged like `agentEdits`.
  agentNoteChanges: defineTable({
    userId: v.id("users"),
    noteId: v.id("notes"),
    author: v.string(), // the API 토큰's name, as in `taskEvents`
    change: agentNoteChangeValidator,
  }).index("by_note", ["noteId"]),

  // One per pair of 노트 where the source's body links to the target,
  // matched to the body on every save. The target's backlinks read it by
  // `by_target`. `before`/`after` are the text around the source's first link
  // to the target, so a backlink previews without reading the body.
  noteLinks: defineTable({
    userId: v.id("users"),
    sourceId: v.id("notes"),
    targetId: v.id("notes"),
    before: v.string(),
    after: v.string(),
  })
    .index("by_source", ["sourceId"])
    .index("by_target", ["targetId"]),

  // One per pair of 노트 and 태스크 where the 노트's body has a checkbox for
  // the 태스크, matched to the body on every save like `noteLinks`. Says how
  // many 노트 a 태스크 sent to the 휴지통 still shows in (ADR-0017).
  noteTaskRefs: defineTable({
    userId: v.id("users"),
    noteId: v.id("notes"),
    taskId: v.id("tasks"),
  })
    .index("by_note", ["noteId"])
    .index("by_task", ["taskId"]),

  // One per pair of 노트 and 태그 in its body, matched to the body on every
  // save like `noteLinks` (ADR-0038). By name, so a 태그 and those under it
  // are one stretch of `by_tag`.
  noteTags: defineTable({
    userId: v.id("users"),
    noteId: v.id("notes"),
    tag: v.string(),
  })
    .index("by_note", ["noteId"])
    .index("by_tag", ["userId", "tag"]),

  // The renames of 태그 that did not fit in one transaction, with the 노트 each
  // has left. One asked for meanwhile is added to `retags`, as those 노트 still
  // have the names from before (ADR-0038).
  tagRenames: defineTable({
    userId: v.id("users"),
    noteIds: v.array(v.id("notes")),
    retags: v.array(v.object(retagFields)),
  }).index("by_user", ["userId"]),

  // One per pair of body and 첨부 it shows, matched to the body on every
  // save like `noteTaskRefs`. A body is a 노트's or a 태스크's detail, so
  // several can share one 첨부, which lives while any of them shows it (ADR-0019).
  attachmentRefs: defineTable({
    userId: v.id("users"),
    holderId: v.union(v.id("notes"), v.id("tasks")),
    attachmentId: v.id("attachments"),
  })
    .index("by_holder", ["holderId"])
    .index("by_attachment", ["attachmentId"]),

  tasks: defineTable({
    userId: v.id("users"),
    title: v.string(),
    status: statusValidator,
    detail: v.optional(v.string()), // JSON of the detail blocks, checkboxes as references (ADR-0014)
    // Raised by every change of `detail`, whoever makes it. Absent is 0 (zk-note#15).
    detailVersion: v.optional(v.number()),
    // The run of edits `detail` came from, or who else wrote it (convex/agentDetail.ts). Agents before zk-note#64 left none.
    detailSaveKey: v.optional(v.string()),
    detailFolded: v.optional(v.boolean()), // detail hidden under its line (ADR-0013)
    dueDate: v.optional(v.string()), // YYYY-MM-DD
    // HH:MM on the clock where the 사용자 is (ADR-0054). Only with a `dueDate`.
    dueTime: v.optional(v.string()),
    tags: v.array(v.string()),
    linkedNoteId: v.optional(v.id("notes")), // note reference
    linkedDate: v.optional(v.string()), // Daily Note date
    sortOrder: v.number(),
    updatedAt: v.number(),
    // Set while the 태스크 is in the 휴지통 (ADR-0017). Purged a while after.
    deletedAt: v.optional(v.number()),
    // Set iff `projectId` is: 1, 2, ... per 프로젝트, never reused (issue #71).
    projectId: v.optional(v.id("projects")),
    number: v.optional(v.number()),
    kind: v.optional(taskKindValidator),
    // Set when the status enters done/canceled from an open one, cleared when it leaves them.
    closedAt: v.optional(v.number()),
    // Only while `canceled`. `duplicateOf` only with `duplicate`.
    closedReason: v.optional(closedReasonValidator),
    duplicateOf: v.optional(v.id("tasks")),
    parentId: v.optional(v.id("tasks")),
    blockedBy: v.optional(v.array(v.id("tasks"))),
    links: v.optional(v.array(v.object({ url: v.string(), title: v.optional(v.string()) }))),
    // 완료 조건, in the order shown (ADR-0023). Changed one item at a time (`criteria.ts`).
    criteria: v.optional(v.array(criterionValidator)),
    // Closing it makes the next one (ADR-0042). Only with a `dueDate`.
    repeat: v.optional(repeatValidator),
    // The 기한 its 반복 gave it, while it is moved from there (`childDueNext`). Only with `repeat`.
    movedFrom: v.optional(v.string()),
    // The one closing it made, and the `updatedAt` that has while nobody has touched it (`keepNext`).
    next: v.optional(v.object({ taskId: v.id("tasks"), madeAt: v.number() })),
    // The API 토큰 name of the agent that made it (ADR-0020). Absent when the
    // 소유자 made it in the app.
    createdBy: v.optional(v.string()),
  })
    .index("by_user", ["userId"])
    .index("by_status", ["userId", "deletedAt", "status"])
    // Closed ones by when they closed. Those closed before `closedAt` was kept come first.
    .index("by_closed", ["userId", "deletedAt", "status", "closedAt"])
    // Open ones that are due (reminders.ts). A 태스크 list keeps closed ones for good.
    .index("by_status_and_due", ["userId", "deletedAt", "status", "dueDate"])
    .index("by_deleted", ["userId", "deletedAt"])
    .index("by_deleted_at", ["deletedAt"])
    .index("by_due_date", ["userId", "deletedAt", "dueDate"])
    // Those with a 시각 (timeNotices.ts), without reading the others of that day.
    .index("by_due_time", ["userId", "deletedAt", "dueDate", "dueTime"])
    .index("by_linked_date", ["userId", "deletedAt", "linkedDate"])
    .index("by_linked_note", ["linkedNoteId"])
    .index("by_parent", ["parentId", "deletedAt"])
    // An agent names a 태스크 as `프로젝트#번호` (ADR-0020).
    .index("by_number", ["projectId", "number"])
    // What the 프로젝트 list says of each: open 태스크 by status, and the latest change.
    .index("by_project_and_status", ["projectId", "deletedAt", "status"])
    // Those of some statuses by 번호, for an agent (`find_tasks`). One moved here has a newer 번호 than its age tells.
    .index("by_project_status_and_number", ["projectId", "deletedAt", "status", "number"])
    .index("by_project_and_updated", ["projectId", "deletedAt", "updatedAt"])
    // 태스크 text is not in any 노트 body (ADR-0014), so the ⌘K palette
    // searches 태스크 titles here, and the rest of them in `taskTexts`.
    .searchIndex("search_title", {
      searchField: "title",
      filterFields: ["userId", "deletedAt"],
    }),

  // When each 태스크 was last changed, one that is gone too (trackedDb.ts,
  // ADR-0059). By when it was committed: a change committed later never has
  // an earlier time, as one by a clock may.
  taskChanges: defineTable({
    userId: v.id("users"),
    taskId: v.id("tasks"),
    at: v.commitTs(),
  })
    .index("by_task", ["taskId"])
    .index("by_at", ["userId", "at"]),

  // A new `epoch` has every app of the 사용자 read its 태스크 anew. 0 until there is one.
  taskEpochs: defineTable({
    userId: v.id("users"),
    epoch: v.number(),
  }).index("by_user", ["userId"]),

  // The text of a 태스크's 상세 and 완료 조건, one per 태스크 with any, matched to
  // it on every change (taskTexts.ts). Kept off `tasks` so lists never read it.
  taskTexts: defineTable({
    userId: v.id("users"),
    taskId: v.id("tasks"),
    text: v.string(),
    // The 태스크's own `deletedAt`, written with it, for the search to filter by.
    deletedAt: v.optional(v.number()),
  })
    .index("by_task", ["taskId"])
    .searchIndex("search_text", {
      searchField: "text",
      filterFields: ["userId", "deletedAt"],
    }),

  // A 프로젝트 numbers its 태스크 from `nextNumber` (issue #71). Names are
  // unique per 소유자, so an agent can name one (#72).
  projects: defineTable({
    userId: v.id("users"),
    name: v.string(),
    nextNumber: v.number(),
    // Set while the 프로젝트 is 보관: kept and readable, but offered nowhere
    // and taking no new 태스크 (ADR-0022).
    archivedAt: v.optional(v.number()),
    // Absent: none was chosen, and it is drawn gray.
    color: v.optional(projectColorValidator),
  }).index("by_name", ["userId", "name"]),

  // One per 노트 or 프로젝트 in the 즐겨찾기, lowest `sortOrder` first (favorites.ts).
  favorites: defineTable({
    userId: v.id("users"),
    targetId: v.union(v.id("notes"), v.id("projects")),
    sortOrder: v.number(),
  })
    .index("by_user_and_order", ["userId", "sortOrder"])
    .index("by_target", ["targetId"]),

  // habits.ts, ADR-0061. None is ever deleted: one that is 그만둔 has a span that ended.
  habits: defineTable({
    userId: v.id("users"),
    // The edit that made it, so that one sent twice makes one.
    key: v.string(),
    ...habitValues,
  }).index("by_user", ["userId"]),

  // One per 습관 and day it was done on. Undone, the row is gone.
  habitChecks: defineTable({
    userId: v.id("users"),
    habitId: v.id("habits"),
    date: v.string(), // the 사용자's YYYY-MM-DD
  })
    .index("by_user_and_date", ["userId", "date"])
    .index("by_habit_and_date", ["habitId", "date"]),

  // The shapes a 노트 can start in (noteTemplates.ts, ADR-0046). No checkbox
  // in one has a 태스크.
  noteTemplates: defineTable({
    userId: v.id("users"),
    name: v.string(),
    doc: v.string(), // ProseMirror JSON, as `noteBodies.doc`
    // Set on the one, if any, a new 데일리 노트 starts from.
    isForDaily: v.optional(v.literal(true)),
  }).index("by_user", ["userId"]),

  // A 태스크's timeline: comments and status changes, in `_creationTime`
  // order. `author` absent means the 소유자 through the app.
  taskEvents: defineTable(
    v.union(
      v.object({
        userId: v.id("users"),
        taskId: v.id("tasks"),
        author: v.optional(v.string()),
        kind: v.literal("comment"),
        body: v.string(),
      }),
      v.object({
        userId: v.id("users"),
        taskId: v.id("tasks"),
        author: v.optional(v.string()),
        kind: v.literal("status"),
        from: statusValidator,
        to: statusValidator,
        closedReason: v.optional(closedReasonValidator),
      }),
    ),
  ).index("by_task", ["taskId"]),

  // An agent acts as the 소유자 with an API 토큰, under its name (ADR-0020).
  // Only the token's SHA-256 is kept.
  apiTokens: defineTable({
    userId: v.id("users"),
    name: v.string(),
    hash: v.string(),
    // Absent on a token that reaches 태스크 only.
    scopes: v.optional(v.array(tokenScopeValidator)),
  })
    .index("by_name", ["userId", "name"])
    .index("by_hash", ["hash"]),

  // One per browser that is told what is due (ADR-0048, reminders.ts). The
  // desktop app tells itself and has none.
  dueReminders: defineTable({
    userId: v.id("users"),
    // The login it was turned on in. Once that is over the browser is told nothing.
    sessionId: v.id("authSessions"),
    // Where the browser is reached, and what a message to it is encrypted with (webPush.ts).
    endpoint: v.string(),
    p256dh: v.string(),
    auth: v.string(),
    showsTitles: v.boolean(),
    // An `Alarm` of dueReminder.ts.
    time: v.string(),
    timeZone: v.string(),
    toldOn: v.optional(v.string()), // YYYY-MM-DD
    nextAt: v.number(),
    // The 시각 it is told of next, `YYYY-MM-DDTHH:MM` in `timeZone`, if one comes before `nextAt` (timeNotices.ts).
    nextTime: v.optional(v.string()),
  })
    .index("by_user", ["userId"])
    .index("by_endpoint", ["endpoint"])
    .index("by_next_at", ["nextAt"]),

  // A right to use one address an 첨부 is read or sent through (ADR-0041).
  // Whoever has the address has it, until it expires, so only its hash is kept.
  fileGrants: defineTable({
    userId: v.id("users"),
    tokenId: v.id("apiTokens"), // the API 토큰 it was given to; it goes with that
    hash: v.string(),
    expiresAt: v.number(),
    use: v.union(
      v.object({ kind: v.literal("read"), noteId: v.id("notes") }),
      v.object({
        kind: v.literal("upload"),
        fileName: v.string(),
        mimeType: v.string(),
        attachmentId: v.optional(v.id("attachments")), // once the file has come
      }),
    ),
  })
    .index("by_hash", ["hash"])
    .index("by_token", ["tokenId", "expiresAt"])
    .index("by_expires_at", ["expiresAt"]),

  // A 대화 with the 봇 (ADR-0027). `updatedAt` is when its latest 말 was written.
  chats: defineTable({
    userId: v.id("users"),
    title: v.string(),
    updatedAt: v.number(),
    // When the 봇 last finished an answer, and the last of those the 소유자 has seen.
    answeredAt: v.optional(v.number()),
    readAt: v.optional(v.number()),
    // What the 봇 was last seen doing, from when it reads the 대화 until it has answered (ADR-0028).
    activity: v.optional(
      v.object({
        kind: botActivityValidator,
        author: v.string(), // the API 토큰's name
        at: v.number(),
      }),
    ),
  }).index("by_user_and_updated", ["userId", "updatedAt"]),

  // What was said in a 대화, in `_creationTime` order. The 소유자's 말 is
  // `waiting` until the 봇 has answered it, the 봇's while it is still writing it.
  chatMessages: defineTable(
    v.union(
      v.object({
        userId: v.id("users"),
        chatId: v.id("chats"),
        from: v.literal("owner"),
        text: v.string(),
        status: v.union(v.literal("waiting"), v.literal("done"), v.literal("failed")),
        // When the 봇 was last called for it.
        calledAt: v.number(),
        // Only while `failed`: why the call did not reach the 봇.
        failure: v.optional(callFailureValidator),
      }),
      v.object({
        userId: v.id("users"),
        chatId: v.id("chats"),
        from: v.literal("bot"),
        author: v.string(), // the API 토큰's name, as in `taskEvents`
        text: v.string(),
        status: v.union(v.literal("waiting"), v.literal("done")),
        updatedAt: v.number(),
      }),
    ),
  )
    .index("by_chat", ["chatId"])
    .index("by_chat_and_status", ["chatId", "status"]),

  // A 소유자's 구글 연결 (ADR-0049), at most one. Everything kept of it names
  // this row, so with the row gone nothing of it is read or written again.
  googleConnections: defineTable({
    userId: v.id("users"),
    state: googleStateValidator,
  }).index("by_user", ["userId"]),

  // A connection being made. `hash` is of the secret the next step must show:
  // the one Google hands back with its answer, and from then on the one the
  // browser that came back has for the app.
  googleRequests: defineTable({
    userId: v.id("users"),
    hash: v.string(),
    returnTo: v.string(),
    answer: v.optional(googleAnswerValidator),
  }).index("by_hash", ["hash"]),

  googleCalendars: defineTable({
    userId: v.id("users"),
    connectionId: v.id("googleConnections"),
    googleId: v.string(),
    name: v.string(),
    isPrimary: v.boolean(),
    // The 소유자's choice. Google's own tick is what it starts as.
    isShown: v.boolean(),
  }).index("by_connection", ["connectionId"]),

  // The 구글 일정 of the six weeks a 캘린더 shows from `from`, replaced whole.
  // It holds `EVENTS_MAX` at most, which fit in one document.
  googlePages: defineTable({
    connectionId: v.id("googleConnections"),
    from: v.string(),
    // When Google was last asked for it, and for which calendars.
    askedAt: v.number(),
    calendarIds: v.array(v.id("googleCalendars")),
    events: v.array(googleEventValidator),
    isCut: v.boolean(), // there were more
  })
    .index("by_connection_and_from", ["connectionId", "from"])
    .index("by_connection_and_asked", ["connectionId", "askedAt"]),

  attachments: defineTable({
    userId: v.id("users"),
    noteId: v.optional(v.id("notes")), // the 노트 it was uploaded into, unless that was gone by then
    storageId: v.id("_storage"), // Convex File Storage
    fileName: v.string(),
    mimeType: v.string(),
    size: v.number(),
    // Of an image. Absent until a client has drawn it (zk-note#55).
    imageSize: v.optional(imageSizeValidator),
    // Set while no body refers to the 첨부, from when the last one stopped.
    // Purged a while after (ADR-0019).
    orphanedAt: v.optional(v.number()),
  })
    .index("by_orphaned_at", ["orphanedAt"])
    // Stored files carry no 소유자 of their own — the attachment record is the
    // only thing that says who a file belongs to. This index lets a create
    // refuse a storageId another 소유자 has already claimed (ADR-0002).
    .index("by_storage", ["storageId"]),
});
