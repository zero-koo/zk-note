// convex/googleCalendar.ts
//
// 구글 연결 (ADR-0049): the 소유자 connects their Google Calendar, picks which
// calendars show, and sees what is in them beside their 태스크. Google is only
// read. Nothing here answers with a token, sealed or not.

import { v } from "convex/values";
import { internal } from "./_generated/api.js";
import type { Doc, Id } from "./_generated/dataModel.js";
import type { MutationCtx, QueryCtx } from "./_generated/server.js";
import { resolveRedirect } from "./authRedirect.ts";
import { assertCalendarDate } from "./dailyNotes.ts";
import { authorizationUrl, CALENDARS_MAX, googleClient, type Trouble } from "./googleApi.ts";
import type { GoogleEvent } from "./googleEvent.ts";
import { getOwned, ownerMutation, ownerQuery, type Reader } from "./owner.ts";
import { newSecret, sha256 } from "./tokenHash.ts";

/** How long the 소유자 may take on Google's pages. The desktop app waits for five. */
export const REQUEST_MS = 10 * 60 * 1000;

/** What came less than this ago is shown without asking Google again. The app looks every five minutes, so each look counts. */
export const FRESH_MS = 4 * 60 * 1000;

const connectionOf = (ctx: Reader): Promise<Doc<"googleConnections"> | null> =>
  ctx.db
    .query("googleConnections")
    .withIndex("by_user", (q) => q.eq("userId", ctx.owner._id))
    .unique();

export const calendarsOf = (
  ctx: Pick<QueryCtx, "db">,
  connectionId: Id<"googleConnections">,
): Promise<Doc<"googleCalendars">[]> =>
  ctx.db
    .query("googleCalendars")
    .withIndex("by_connection", (q) => q.eq("connectionId", connectionId))
    .take(CALENDARS_MAX);

export const pageOf = (
  ctx: Pick<QueryCtx, "db">,
  connectionId: Id<"googleConnections">,
  from: string,
): Promise<Doc<"googlePages"> | null> =>
  ctx.db
    .query("googlePages")
    .withIndex("by_connection_and_from", (q) => q.eq("connectionId", connectionId).eq("from", from))
    .unique();

export const requestOf = (ctx: Pick<QueryCtx, "db">, hash: string): Promise<Doc<"googleRequests"> | null> =>
  ctx.db
    .query("googleRequests")
    .withIndex("by_hash", (q) => q.eq("hash", hash))
    .unique();

const shownIds = (calendars: Doc<"googleCalendars">[]) => calendars.filter(({ isShown }) => isShown).map(({ _id }) => _id);

export interface GoogleStatus {
  /** Whether this deployment can talk to Google at all. */
  isAvailable: boolean;
  connection: {
    trouble: Trouble | null;
    calendars: { _id: Id<"googleCalendars">; name: string; isPrimary: boolean; isShown: boolean }[];
  } | null;
}

export const status = ownerQuery({
  args: {},
  handler: async (ctx): Promise<GoogleStatus> => {
    const isAvailable = googleClient() !== null;
    const connection = await connectionOf(ctx);
    if (connection === null) {
      return { isAvailable, connection: null };
    }
    const calendars = (await calendarsOf(ctx, connection._id))
      .map(({ _id, name, isPrimary, isShown }) => ({ _id, name, isPrimary, isShown }))
      .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.name.localeCompare(b.name, "ko"));
    const { state } = connection;
    const trouble = state.kind === "lost" ? "lost" : (state.trouble ?? null);
    return { isAvailable, connection: { trouble, calendars } };
  },
});

/** What is known of the six weeks from `from`, in the calendars shown. `null` without a connection. */
export const page = ownerQuery({
  args: { from: v.string() },
  handler: async (ctx, { from }): Promise<{ events: GoogleEvent[]; isCut: boolean } | null> => {
    const connection = await connectionOf(ctx);
    if (connection === null) {
      return null;
    }
    const known = await pageOf(ctx, connection._id, from);
    const shown = new Set(shownIds(await calendarsOf(ctx, connection._id)));
    return {
      events: known?.events.filter(({ calendarId }) => shown.has(calendarId)) ?? [],
      isCut: known?.isCut ?? false,
    };
  },
});

/** The 소유자 is looking at the six weeks from `from`: ask Google for them, unless it was asked just now. */
export const look = ownerMutation({
  args: { from: v.string() },
  handler: async (ctx, { from }) => {
    assertCalendarDate(from);
    const connection = await connectionOf(ctx);
    if (connection?.state.kind !== "live" || googleClient() === null) {
      return;
    }
    const calendarIds = shownIds(await calendarsOf(ctx, connection._id));
    const known = await pageOf(ctx, connection._id, from);
    const askedAt = Date.now();
    if (known === null) {
      await ctx.db.insert("googlePages", {
        connectionId: connection._id,
        from,
        askedAt,
        calendarIds,
        events: [],
        isCut: false,
      });
    } else {
      const isWhole = calendarIds.every((id) => known.calendarIds.includes(id));
      if (isWhole && askedAt - known.askedAt < FRESH_MS) {
        return;
      }
      await ctx.db.patch(known._id, { askedAt, calendarIds });
    }
    await ctx.scheduler.runAfter(0, internal.googleJobs.refresh, { connectionId: connection._id, page: { from, askedAt } });
  },
});

export const show = ownerMutation({
  args: { calendarId: v.id("googleCalendars"), isShown: v.boolean() },
  handler: async (ctx, { calendarId, isShown }) => {
    await getOwned(ctx, "googleCalendars", calendarId);
    await ctx.db.patch(calendarId, { isShown });
  },
});

/** Google's page to send the 소유자 to, who comes back to `returnTo`. */
export const connect = ownerMutation({
  args: { returnTo: v.string() },
  handler: async (ctx, { returnTo }): Promise<string> => {
    const client = googleClient();
    const siteUrl = process.env.SITE_URL;
    if (client === null || siteUrl === undefined) {
      throw new Error("Google Calendar is not set up on this deployment");
    }
    const state = newSecret();
    const requestId = await ctx.db.insert("googleRequests", {
      userId: ctx.owner._id,
      hash: await sha256(state),
      returnTo: resolveRedirect(returnTo, siteUrl),
    });
    await ctx.scheduler.runAfter(REQUEST_MS, internal.googleJobs.dropRequest, { requestId });
    return authorizationUrl(client, state);
  },
});

export type Finish = "connected" | "denied" | "partial" | "failed" | "expired";

/**
 * The browser came back with `ticket`. Whoever it was that said yes to Google,
 * their calendars are connected only by the 소유자 who asked, in the browser it
 * was said in: a link to Google sent to someone else connects nothing.
 */
export const finish = ownerMutation({
  args: { ticket: v.string() },
  handler: async (ctx, { ticket }): Promise<Finish> => {
    const hash = await sha256(ticket);
    const request = await requestOf(ctx, hash);
    if (request?.answer === undefined || request.userId !== ctx.owner._id) {
      return "expired";
    }
    await ctx.db.delete(request._id);
    if (request.answer.kind !== "granted") {
      return request.answer.kind;
    }
    const state = { kind: "live" as const, token: request.answer.token };
    const connection = await connectionOf(ctx);
    const connectionId = connection?._id ?? (await ctx.db.insert("googleConnections", { userId: ctx.owner._id, state }));
    if (connection !== null) {
      await ctx.db.patch(connectionId, { state });
    }
    await ctx.scheduler.runAfter(0, internal.googleJobs.refresh, { connectionId });
    return "connected";
  },
});

/** Forget the connection, with its token, calendars and 일정, and have Google forget it. */
export const disconnect = ownerMutation({
  args: {},
  handler: async (ctx) => {
    const connection = await connectionOf(ctx);
    if (connection === null) {
      return;
    }
    await ctx.db.delete(connection._id);
    for (const { _id } of await calendarsOf(ctx, connection._id)) {
      await ctx.db.delete(_id);
    }
    await dropPages(ctx, connection._id);
    const { state } = connection;
    if (state.kind === "live") {
      await ctx.scheduler.runAfter(0, internal.googleJobs.revoke, { userId: ctx.owner._id, token: state.token, tries: 0 });
    }
  },
});

/** A page may be 1 MiB of the 16 a transaction reads. */
const PAGE_BATCH = 8;

/** Forget the 일정 kept for a connection, those that do not fit in this transaction right after it. */
export async function dropPages(ctx: MutationCtx, connectionId: Id<"googleConnections">): Promise<void> {
  const pages = await ctx.db
    .query("googlePages")
    .withIndex("by_connection_and_from", (q) => q.eq("connectionId", connectionId))
    .take(PAGE_BATCH);
  for (const { _id } of pages) {
    await ctx.db.delete(_id);
  }
  if (pages.length === PAGE_BATCH) {
    await ctx.scheduler.runAfter(0, internal.googleJobs.dropMorePages, { connectionId });
  }
}
