/// <reference types="vite/client" />
/**
 * The owner module is the single pass-through point for every backend
 * function (ADR-0002). These tests cover the wrapper itself: what happens
 * before any handler body starts running.
 *
 * `folders.list` is used as the vehicle — it is an ordinary wrapped function,
 * so exercising it exercises the wrapper. Nothing here reaches into the
 * module's internals.
 */

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api.js";
import { identityOf, seedFolder, twoOwners } from "./fixtures.test.ts";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");

// Globs every depth, not just the top level, so a function tucked into
// convex/notes/list.ts cannot slip past the audit below.
const sources = import.meta.glob("./**/*.ts", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

/**
 * Does this file declare Convex functions itself, i.e. bypass the 소유자
 * wrapper?
 *
 * The rule is deliberately blunt: **any value import from `_generated/server`
 * counts.** A wrapped module gets its builders from `./owner` and needs
 * nothing from there at runtime, so a value import is already the tell. Naming
 * the builders instead (`query`, `mutation`, …) would mean maintaining a list
 * that silently misses whatever Convex adds next — `internalMutation`,
 * `httpAction`, a namespace import — which is exactly how this check leaked
 * before. Type-only imports are free; they generate no code.
 *
 * Matching is on source text, so it accepts either quote style, any depth of
 * relative path, and clauses spanning lines. `[^;]` keeps a match from
 * smearing across a statement boundary into an unrelated import.
 */
function declaresRawFunctions(src: string): boolean {
  // trackedDb.ts hands on `internalMutation`, and is no wrapper (ADR-0059).
  const importRe =
    /import\s+(?<type>type\s+)?(?<clause>[^;]*?)\s+from\s+['"][^'"]*(?:_generated\/server(?:\.js)?|\/trackedDb\.ts)['"]/gu;

  for (const match of src.matchAll(importRe)) {
    if (match[1]) {
      continue; // `import type { ... } from ...`
    }

    // `import { type A, type B } from ...` also generates no code.
    const named = match[2].match(/^\{(?<bindings>[\s\S]*)\}$/u);
    if (named) {
      const bindings = named[1]
        .split(",")
        .map((binding) => binding.trim())
        .filter(Boolean);
      if (bindings.length > 0 && bindings.every((b) => /^type\s/u.test(b))) {
        continue;
      }
    }
    return true;
  }
  return false;
}

/**
 * Which backend files import `name` from `@convex-dev/auth/server`?
 *
 * The wrapper audit above reads `_generated/server` imports, and that is all it
 * can see. Convex Auth declares public functions of its own (`signIn`,
 * `signOut`, `store`, `isAuthenticated`) from inside the library, so they carry
 * no such import and the audit is blind to them (ADR-0007). These checks close
 * that gap the only way that stays honest: by pinning the *declaration sites*.
 * One import per concern, each in exactly one file.
 */
function importsFromAuthLibrary(src: string, name: string): boolean {
  // `[^;{}]` is the same guard `declaresRawFunctions` spells `[^;]`: without
  // it the lazy body happily swallows an earlier import's closing brace and
  // reports whatever binding list it lands on. Newlines are still allowed, so
  // a clause split over several lines matches.
  const importRe = /import\s+(?<type>type\s+)?\{(?<bindings>[^;{}]*)\}\s+from\s+['"]@convex-dev\/auth\/server['"]/gu;

  for (const match of src.matchAll(importRe)) {
    if (match[1]) {
      continue; // `import type { ... }` generates no code.
    }
    const bindings = match[2].split(",").map((binding) => binding.trim());
    if (bindings.some((b) => new RegExp(`^${name}\\b`, "u").test(b))) {
      return true;
    }
  }
  return false;
}

const backendFiles = Object.keys(sources).filter(
  (path) => !(path.endsWith(".test.ts") || path.startsWith("./_generated/")) && path !== "./schema.ts",
);

/** Every non-generated source under convex/, schema included. */
const allSourceFiles = Object.keys(sources).filter(
  (path) => !(path.endsWith(".test.ts") || path.startsWith("./_generated/")),
);

describe("owner resolution", () => {
  it("rejects a caller with no identity", async () => {
    const t = convexTest(schema, modules);

    await expect(t.query(api.folders.list, {})).rejects.toThrow(/not authenticated/iu);
  });

  // Under Convex Auth (ADR-0007) signing in is what creates the record, so
  // "authenticated but no record" is no longer first login — it is a token
  // that outlived the 사용자 it names. The wrapper must still refuse rather
  // than fall through to an undefined owner.
  it("rejects a token whose 사용자 record is gone", async () => {
    const { t, me } = await twoOwners();
    await t.run(async (ctx) => await ctx.db.delete(me));

    await expect(t.withIdentity(identityOf(me)).query(api.folders.list, {})).rejects.toThrow(/no user record/iu);
  });

  // getAuthUserId() slices the token's `sub` claim and hands the result back
  // typed as an id without ever checking it against this deployment. The
  // module normalizes it, so a forged subject is refused the same way as a
  // missing record instead of blowing up inside ctx.db.get.
  it("rejects a token whose subject is not an id at all", async () => {
    const t = convexTest(schema, modules);
    const forged = t.withIdentity({ subject: "not-an-id|session" });

    await expect(forged.query(api.folders.list, {})).rejects.toThrow(/no user record/iu);
  });

  it("runs the handler with the 소유자 resolved once a record exists", async () => {
    const { t, asMe, me } = await twoOwners();
    await seedFolder(t, me, "내 폴더");

    const folders = await asMe.query(api.folders.list, {});

    expect(folders.map((f) => f.name)).toEqual(["내 폴더"]);
  });

  it("scopes results to the 소유자, never another's", async () => {
    const { t, asMe, me, them } = await twoOwners();
    await seedFolder(t, me, "내 폴더");
    await seedFolder(t, them, "남의 폴더");

    const folders = await asMe.query(api.folders.list, {});

    expect(folders.map((f) => f.name)).toEqual(["내 폴더"]);
  });
});

describe("the wrapper is structural, not a convention", () => {
  // Guards ADR-0002's core claim: a function that skips the wrapper shows up
  // in one search. If someone adds a backend function with the raw `query` or
  // `mutation` builder, this fails.
  it("declares every backend function through the 소유자 wrapper", () => {
    const bypassing = backendFiles.filter((path) => declaresRawFunctions(sources[path]));

    // The backfills are one-off internal migrations (#49, ADR-0017), run from
    // the CLI with no caller to resolve; each is deleted once it has run.
    // crons.ts holds the scheduled purges of the 휴지통 and of 첨부 no body
    // shows (ADR-0019), which have no caller either.
    // mcp.ts is the agents' HTTP route (ADR-0020): it resolves no 소유자
    // itself, and every read and write it makes goes through an
    // agentQuery/agentMutation that resolves one from the API 토큰.
    // fileRoutes.ts serves the addresses agents move files through, and
    // fileGrants.ts resolves the 소유자 of one from the secret in it, which
    // stands in for the API 토큰 it was given to (ADR-0041).
    // chatJobs.ts holds what a 대화 change leaves for the scheduler (ADR-0027).
    // googleJobs.ts talks to Google for a 구글 연결, and takes the browser back
    // from it. It finds whose by a secret, or is told by the scheduler (ADR-0049).
    // reminderJobs.ts holds what the scheduler does for the 마감 알림 (ADR-0048).
    expect(bypassing.sort()).toEqual([
      "./auth.ts",
      "./backfillAttachmentRefs.ts",
      "./backfillNoteLinks.ts",
      "./backfillNoteTags.ts",
      "./backfillNoteTaskRefs.ts",
      "./backfillTaskParents.ts",
      "./backfillTaskTexts.ts",
      "./chatJobs.ts",
      "./crons.ts",
      "./fileGrants.ts",
      "./fileRoutes.ts",
      "./googleJobs.ts",
      "./mcp.ts",
      "./migrateCriteria.ts",
      "./owner.ts",
      "./reminderJobs.ts",
      // trackedDb.ts has every mutation tell of the 태스크 it writes (ADR-0059).
      "./trackedDb.ts",
    ]);
  });

  // A write to `tasks` past trackedDb.ts would leave the apps that keep the
  // 태스크 showing the old one (ADR-0059).
  it("gives no mutation a `db` that keeps a write to itself", () => {
    const builders = /import\s+\{[^}]*\b(?:internalMutation|mutation)\b[^}]*\}\s+from\s+"\.\/_generated\/server\.js"/u;
    expect(backendFiles.filter((path) => builders.test(sources[path])).sort()).toEqual(["./owner.ts", "./trackedDb.ts"]);
  });

  // Keeps the check above honest: these two files really do use the raw
  // builders, so the detector above is matching something rather than
  // silently returning false for every file.
  it("sees the raw builders where they genuinely are", () => {
    expect(declaresRawFunctions(sources["./auth.ts"])).toBe(true);
    expect(declaresRawFunctions(sources["./owner.ts"])).toBe(true);
    expect(declaresRawFunctions(sources["./notes.ts"])).toBe(false);
  });

  // The audit is only as good as its detector, and the detector reads source
  // text. These pin the ways a bypass could dress itself up.
  it.each([
    ["double quotes", 'import { mutation } from "./_generated/server.js";'],
    ["single quotes", "import { mutation } from './_generated/server';"],
    ["a subdirectory", 'import { query } from "../_generated/server.js";'],
    ["an internal builder", 'import { internalMutation } from "./_generated/server.js";'],
    ["a namespace import", 'import * as server from "./_generated/server.js";'],
    ["a renamed binding", 'import { mutation as m } from "./_generated/server.js";'],
    ["a multiline clause", 'import {\n  query,\n  mutation,\n} from "./_generated/server.js";'],
  ])("catches a bypass declared with %s", (_label, src) => {
    expect(declaresRawFunctions(src)).toBe(true);
  });

  it.each([
    ["a type-only import", 'import type { QueryCtx } from "./_generated/server.js";'],
    ["inline type bindings", 'import { type QueryCtx } from "./_generated/server.js";'],
    ["the wrapper module", 'import { ownerQuery } from "./owner";'],
  ])("does not cry wolf over %s", (_label, src) => {
    expect(declaresRawFunctions(src)).toBe(false);
  });

  it("does not smear across statements to accuse an innocent file", () => {
    const src = [
      'import { v } from "convex/values";',
      'import { ownerQuery } from "./owner";',
      'import type { QueryCtx } from "./_generated/server.js";',
    ].join("\n");

    expect(declaresRawFunctions(src)).toBe(false);
  });

  it("covers the whole backend, not an empty file list", () => {
    expect(backendFiles.sort()).toEqual([
      // agentAdditions.ts declares no functions — it tells what agents added
      // around a 노트's body, for notes.ts (ADR-0030).
      "./agentAdditions.ts",
      // agentDetail.ts declares no functions — it reads and writes a 태스크's
      // detail as an agent's Markdown, for agentTools.ts (ADR-0035).
      "./agentDetail.ts",
      // agentEdits.ts declares no functions — it saves an agent's change to a
      // 노트 and takes it back, for noteTools.ts (ADR-0030).
      "./agentEdits.ts",
      // agentNoteChange.ts declares no functions — it keeps what else an agent
      // changed of a 노트, for noteOrganizing.ts (ADR-0040).
      "./agentNoteChange.ts",
      // The tools agents call through the MCP route (ADR-0020).
      "./agentTools.ts",
      // API 토큰 the 소유자 makes for agents (ADR-0020).
      "./apiTokens.ts",
      // appliedEdits.ts declares no functions — it makes an edit sent twice
      // apply once, for notes.ts and taskEdits.ts (ADR-0026).
      "./appliedEdits.ts",
      "./attachments.ts",
      // auth.config.ts declares no functions — it names the JWT issuer the
      // deployment trusts. In scope so that it cannot grow one unnoticed.
      "./auth.config.ts",
      "./auth.ts",
      // authRedirect.ts declares no functions — it is the pure redirect
      // whitelist auth.ts hands to Convex Auth (ADR-0004, issue #5).
      "./authRedirect.ts",
      "./backfillAttachmentRefs.ts",
      "./backfillNoteLinks.ts",
      "./backfillNoteTags.ts",
      "./backfillNoteTaskRefs.ts",
      "./backfillTaskParents.ts",
      "./backfillTaskTexts.ts",
      // botWebhook.ts declares no functions — it signs and makes the call that
      // wakes the 봇, for chatJobs.ts (ADR-0028).
      "./botWebhook.ts",
      // The 캘린더 월간 뷰's read (issue #51).
      "./calendar.ts",
      "./changedTasks.ts",
      "./chatJobs.ts",
      // chatStatus.ts declares no functions — it says why a call to the 봇
      // failed and what the 봇 is doing, for the backend and the app.
      "./chatStatus.ts",
      // The tools the 봇 answers a 대화 with, through the MCP route (ADR-0028).
      "./chatTools.ts",
      // 대화 with the 봇 (ADR-0027).
      "./chats.ts",
      // codeUnitOrder.ts declares no functions — it is the order ids and names
      // are sorted in where the same list has to come out everywhere.
      "./codeUnitOrder.ts",
      // A 태스크's 완료 조건 (ADR-0023).
      "./criteria.ts",
      // criterion.ts declares no functions — it holds the 완료 조건 shape and
      // the changes to it, for the backend and the app.
      "./criterion.ts",
      // The scheduled 휴지통 purge (ADR-0017).
      "./crons.ts",
      "./dailyNotes.ts",
      // dueReminder.ts declares no functions — it says when a 마감 알림 comes and
      // in what words, for the backend and the app (ADR-0048).
      "./dueReminder.ts",
      // dueTime.ts declares no functions — it says what a 시각 of a 기한 is
      // (ADR-0054).
      "./dueTime.ts",
      // The 즐겨찾기 at the top of the sidebar (zk-note#139).
      "./favorites.ts",
      // Where the bytes of an 첨부 go to and from an agent, and the grants
      // that say whose they are (ADR-0041).
      "./fileGrants.ts",
      "./fileRoutes.ts",
      "./folders.ts",
      // googleApi.ts declares no functions — it makes the calls to Google, for
      // googleCalendar.ts and googleJobs.ts (ADR-0049).
      "./googleApi.ts",
      // The 구글 연결 and the 구글 일정 (ADR-0049).
      "./googleCalendar.ts",
      // googleEvent.ts declares no functions — it holds the 구글 일정 shape, and
      // reads one out of what Google answers, for the backend and the app.
      "./googleEvent.ts",
      "./googleJobs.ts",
      // googleState.ts declares no functions — it holds where a 구글 연결 stands.
      "./googleState.ts",
      // habit.ts declares no functions — what a 습관 is and how its days are counted (ADR-0061).
      "./habit.ts",
      "./habits.ts",
      // http.ts mounts Convex Auth's routes, the MCP route and Google's way back.
      "./http.ts",
      // imageSize.ts declares no functions — it says how large an image can be,
      // for the backend and the app (zk-note#55).
      "./imageSize.ts",
      // keptVersions.ts declares no functions — it says what goes into the 지난
      // 기록 of a 노트, for notes.ts and crons.ts (ADR-0052).
      "./keptVersions.ts",
      // limits.ts declares no functions — it holds the read caps the list
      // queries take(). It is in the audit's scope so that adding functions
      // to it later cannot slip past the wrapper check.
      "./limits.ts",
      // The three markdown files declare no functions — they turn a body into
      // Markdown and back, for the tools agents call (ADR-0035).
      "./markdownLinks.ts",
      "./markdownRead.ts",
      "./markdownWrite.ts",
      // The MCP route agents call (ADR-0020).
      "./mcp.ts",
      "./migrateCriteria.ts",
      // noteDoc.ts declares no functions — it reads a 노트 body's JSON
      // document, for notes.ts and for the editor (ADR-0014).
      "./noteDoc.ts",
      // The tools agents read and put in 첨부 with (ADR-0041).
      "./noteFiles.ts",
      "./noteGraph.ts",
      // noteLines.ts declares no functions — it reads a body as numbered lines
      // and replaces them, for noteTools.ts.
      "./noteLines.ts",
      // The tools agents keep 노트 in order with (ADR-0040).
      "./noteOrganizing.ts",
      // Which 프로젝트 a 노트 is in (zk-note#147).
      "./noteProjects.ts",
      // 템플릿 a 노트 can start in (ADR-0046).
      "./noteTemplates.ts",
      // The tools agents read and change 노트 with (ADR-0030).
      "./noteTools.ts",
      // The 지난 기록 of a 노트 (ADR-0052).
      "./noteVersions.ts",
      "./notes.ts",
      "./owner.ts",
      // projectColors.ts declares no functions — it names the colors a
      // 프로젝트 can have, for the backend and the app (ADR-0022).
      "./projectColors.ts",
      // 프로젝트 that number 태스크 (issue #71).
      "./projects.ts",
      // The 마감 알림, and what the scheduler does for it (ADR-0048).
      "./reminderJobs.ts",
      "./reminders.ts",
      // reorder.ts declares no functions — it moves one of a list, for
      // favorites.ts and for the app, which shows it at once.
      "./reorder.ts",
      // The ⌘K palette's read (issue #48).
      "./search.ts",
      // searchTerms.ts declares no functions — it reads a search query, for
      // search.ts and for the palette's rows.
      "./searchTerms.ts",
      // tagLines.ts declares no functions — it writes 태그 in a body and takes
      // them out, for noteOrganizing.ts (ADR-0040).
      "./tagLines.ts",
      // tagText.ts declares no functions — it says what a 태그 is in a text, for
      // the backend and the editor (ADR-0038).
      "./tagText.ts",
      // The 태그 of the 노트 (ADR-0038).
      "./tags.ts",
      // taskChange.ts declares no functions — it says what one change of a
      // 태스크 is and when it clashes, for the backend and the app (ADR-0026).
      "./taskChange.ts",
      // What an app that keeps the 태스크 reads of them (ADR-0059).
      "./taskChanges.ts",
      // Edits of a 태스크 kept on a device until answered (ADR-0026).
      "./taskEdits.ts",
      // A 태스크's timeline (issue #71).
      "./taskEvents.ts",
      // taskLinks.ts declares no functions — it says which 태스크 links are
      // taken, for the backend and the app.
      "./taskLinks.ts",
      // taskRepeat.ts declares no functions — it says which days a 반복 falls on,
      // for the backend and the app (ADR-0042).
      "./taskRepeat.ts",
      // taskStatus.ts declares no functions — it holds the 태스크 status,
      // closed reason and kind vocabulary, for the backend and the app.
      "./taskStatus.ts",
      // taskTexts.ts declares no functions — it keeps what the ⌘K palette finds
      // a 태스크 by besides its title, for whatever changes one (zk-note#169).
      "./taskTexts.ts",
      // taskTree.ts declares no functions — it takes a 태스크 with those under it.
      "./taskTree.ts",
      "./tasks.ts",
      // Several 태스크 changed in one transaction (ADR-0053).
      "./tasksTogether.ts",
      // templateDoc.ts declares no functions — it says what a 템플릿 may hold and
      // what it becomes in a 노트, for the backend and the app (ADR-0046).
      "./templateDoc.ts",
      // timeNotices.ts declares no functions — it has browsers told of a 태스크
      // at its 시각, for tasks.ts and reminderJobs.ts (ADR-0055).
      "./timeNotices.ts",
      // tokenHash.ts declares no functions — it makes and hashes API 토큰,
      // for the app and the MCP route.
      "./tokenHash.ts",
      // trackedDb.ts tells of each 태스크 a mutation writes (ADR-0059).
      "./trackedDb.ts",
      // Deleting for good what is in the 휴지통 (ADR-0060).
      "./trash.ts",
      // tree.ts is the 사이드바 트리 read model (issue #7).
      "./tree.ts",
      // webPush.ts declares no functions — it encrypts, signs and sends one push
      // message, for reminderJobs.ts (ADR-0048).
      "./webPush.ts",
    ]);
  });
});

describe("the auth library has one seat per concern", () => {
  // The invariant ADR-0002 traded on and ADR-0007 had to keep: swapping the
  // auth library is a one-module change. If identity resolution leaks into a
  // second file, this is what says so.
  it("resolves an identity in exactly one module", () => {
    const readers = allSourceFiles.filter((path) => importsFromAuthLibrary(sources[path], "getAuthUserId"));

    expect(readers).toEqual(["./owner.ts"]);
  });

  // `convexAuth()` is what declares signIn/signOut/store/isAuthenticated —
  // public functions that never pass the 소유자 wrapper. One call site means
  // one place to read to know what they are.
  it("declares the library's public functions in exactly one module", () => {
    const declarers = allSourceFiles.filter((path) => importsFromAuthLibrary(sources[path], "convexAuth"));

    expect(declarers).toEqual(["./auth.ts"]);
  });

  it("owns the auth tables in exactly one module", () => {
    const definers = allSourceFiles.filter((path) => importsFromAuthLibrary(sources[path], "authTables"));

    expect(definers).toEqual(["./schema.ts"]);
  });

  // Keeps the detector above honest — it has to be capable of saying "no".
  it.each([
    ["a type-only import", 'import type { GenericActionCtx } from "@convex-dev/auth/server";'],
    ["a different binding", 'import { authTables } from "@convex-dev/auth/server";'],
    ["another package", 'import { getAuthUserId } from "somewhere/else";'],
  ])("does not report getAuthUserId for %s", (_label, src) => {
    expect(importsFromAuthLibrary(src, "getAuthUserId")).toBe(false);
  });

  it.each([
    ["a lone binding", 'import { getAuthUserId } from "@convex-dev/auth/server";'],
    ["one binding among several", 'import { authTables, getAuthUserId } from "@convex-dev/auth/server";'],
    ["a renamed binding", 'import { getAuthUserId as whoIsIt } from "@convex-dev/auth/server";'],
    ["a multiline clause", 'import {\n  convexAuth,\n  getAuthUserId,\n} from "@convex-dev/auth/server";'],
    // The bug this detector shipped with: the match started at an earlier
    // import's brace and smeared over the statement boundary, so the real
    // binding list was never read and every file came back clean.
    [
      "an import preceded by an unrelated one",
      'import { defineSchema } from "convex/server";\nimport { getAuthUserId } from "@convex-dev/auth/server";',
    ],
  ])("reports getAuthUserId for %s", (_label, src) => {
    expect(importsFromAuthLibrary(src, "getAuthUserId")).toBe(true);
  });
});

describe("the documented wrapper exception", () => {
  it("answers 'nobody' rather than throwing when logged out, so the UI can gate", async () => {
    const t = convexTest(schema, modules);

    expect(await t.query(api.auth.currentUser, {})).toBeNull();
  });

  it("answers with the 사용자's own record once they are signed in", async () => {
    const { asMe, me } = await twoOwners();

    expect(await asMe.query(api.auth.currentUser, {})).toMatchObject({
      _id: me,
    });
  });

  // The gate has to keep working for a token that outlived its 사용자 — the
  // screen behind it is closed either way, and a rejection here would turn a
  // stale session into an error screen instead of a login screen.
  it("still answers 'nobody' when the token's 사용자 record is gone", async () => {
    const { t, me } = await twoOwners();
    await t.run(async (ctx) => await ctx.db.delete(me));

    expect(await t.withIdentity(identityOf(me)).query(api.auth.currentUser, {})).toBeNull();
  });
});
