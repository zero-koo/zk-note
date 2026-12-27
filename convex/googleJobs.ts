// convex/googleJobs.ts
//
// What the 구글 연결 does with no 소유자 calling (ADR-0049): Google sending the
// browser back, and the calls to Google. The route finds the request by the
// secret in the address, and the rest are internal and are told which row.

import { type Infer, v } from "convex/values";
import { internal } from "./_generated/api.js";
import type { Doc, Id } from "./_generated/dataModel.js";
import { httpAction, internalAction, internalQuery, type QueryCtx } from "./_generated/server.js";
import { LOOPBACK_CALLBACK_PATH } from "./authRedirect.ts";
import {
  accessToken,
  EVENTS_MAX,
  foundCalendarValidator,
  type GoogleClient,
  GoogleError,
  googleClient,
  listCalendars,
  listEvents,
  openToken,
  redeemCode,
  revokeToken,
  sealToken,
  type Trouble,
  troubleValidator,
} from "./googleApi.ts";
import { calendarsOf, dropPages, FRESH_MS, pageOf, requestOf } from "./googleCalendar.ts";
import { type GoogleEvent, googleEventValidator } from "./googleEvent.ts";
import { googleAnswerValidator } from "./googleState.ts";
import { newSecret, sha256 } from "./tokenHash.ts";
import { internalMutation } from "./trackedDb.ts";

/** What nobody has looked at for this long is not worth keeping. */
const PAGE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

type Answer = Infer<typeof googleAnswerValidator>;

/** Sends the browser on to the app with a ticket for what Google said, good once. */
export const googleCallback = httpAction(async (ctx, request) => {
  const params = new URL(request.url).searchParams;
  const hash = await sha256(params.get("state") ?? "");
  if (!(await ctx.runQuery(internal.googleJobs.isAsked, { hash }))) {
    return staleRequest();
  }
  const answer = await readAnswer(params);
  const ticket = newSecret();
  const returnTo: string | null = await ctx.runMutation(internal.googleJobs.keepAnswer, {
    hash,
    ticketHash: await sha256(ticket),
    answer,
  });
  if (returnTo === null) {
    return staleRequest();
  }
  const url = new URL(returnTo);
  // The desktop app's listener takes `code` (oauth_loopback.rs), which on the web is sign-in's.
  url.searchParams.set(url.pathname === LOOPBACK_CALLBACK_PATH ? "code" : "google", ticket);
  return new Response(null, { status: 302, headers: { Location: url.toString(), ...PRIVATE } });
});

const PRIVATE = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

const staleRequest = () =>
  new Response("연결을 시작한 지 오래되었습니다. ZK-Note 의 설정에서 다시 연결하세요.", {
    status: 400,
    headers: { "Content-Type": "text/plain; charset=utf-8", ...PRIVATE },
  });

async function readAnswer(params: URLSearchParams): Promise<Answer> {
  if (params.get("error") === "access_denied") {
    return { kind: "denied" };
  }
  const client = googleClient();
  const code = params.get("code");
  if (client === null || code === null) {
    return { kind: "failed" };
  }
  try {
    const token = await redeemCode(client, code);
    return token === null ? { kind: "partial" } : { kind: "granted", token: await sealToken(client, token) };
  } catch (error) {
    logTrouble("connecting", error);
    return { kind: "failed" };
  }
}

/** Says what kind of trouble it was, and nothing Google or the runtime said of it. */
function logTrouble(doing: string, error: unknown): Trouble {
  const { trouble, status } = error instanceof GoogleError ? error : { trouble: "unreachable" as const, status: undefined };
  console.error(`Google Calendar, ${doing}: ${trouble}${status === undefined ? "" : ` (${status})`}`);
  return trouble;
}

export const isAsked = internalQuery({
  args: { hash: v.string() },
  handler: async (ctx, { hash }): Promise<boolean> => {
    const request = await requestOf(ctx, hash);
    return request !== null && request.answer === undefined;
  },
});

export const keepAnswer = internalMutation({
  args: {
    hash: v.string(),
    ticketHash: v.string(),
    answer: googleAnswerValidator,
  },
  handler: async (ctx, { hash, ticketHash, answer }): Promise<string | null> => {
    const request = await requestOf(ctx, hash);
    if (request === null || request.answer !== undefined) {
      return null;
    }
    await ctx.db.patch(request._id, { hash: ticketHash, answer });
    return request.returnTo;
  },
});

export const dropRequest = internalMutation({
  args: { requestId: v.id("googleRequests") },
  handler: async (ctx, { requestId }) => {
    if ((await ctx.db.get(requestId)) !== null) {
      await ctx.db.delete(requestId);
    }
  },
});

/** Read from Google which calendars there are and, given a `page`, what the ones shown hold in its six weeks. */
export const refresh = internalAction({
  args: {
    connectionId: v.id("googleConnections"),
    page: v.optional(v.object({ from: v.string(), askedAt: v.number() })),
  },
  handler: async (ctx, { connectionId, page }): Promise<void> => {
    const client = googleClient();
    const token: string | null = await ctx.runQuery(internal.googleJobs.tokenOf, { connectionId });
    if (client === null || token === null) {
      return;
    }
    try {
      const access = await accessToken(client, await openToken(client, token));
      const calendars = await listCalendars(client, access);
      const shown: ShownCalendar[] = await ctx.runMutation(internal.googleJobs.keepCalendars, {
        connectionId,
        token,
        calendars,
      });
      if (page === undefined) {
        return;
      }
      const read = await readPage(client, access, shown, page.from);
      await ctx.runMutation(internal.googleJobs.keepPage, { connectionId, token, ...page, ...read });
    } catch (error) {
      const trouble = logTrouble("reading", error);
      await ctx.runMutation(internal.googleJobs.keepTrouble, { connectionId, token, trouble, from: page?.from });
    }
  },
});

type ShownCalendar = Pick<Doc<"googleCalendars">, "_id" | "googleId">;

async function readPage(client: GoogleClient, access: string, shown: ShownCalendar[], from: string) {
  const lists = await Promise.all(
    shown.map(async ({ _id, googleId }) => {
      try {
        const { events, isCut } = await listEvents(client, access, { googleId, from });
        return { events: events.map((event) => ({ ...event, calendarId: _id })), isCut };
      } catch (error) {
        // Google gave the list of calendars, so this is about the one, which must not keep the others from showing.
        if (!(error instanceof GoogleError && error.trouble === "refused")) {
          throw error;
        }
        logTrouble("reading one calendar", error);
        return { events: [], isCut: false };
      }
    }),
  );
  const events: GoogleEvent[] = lists.flatMap((list) => list.events);
  return {
    calendarIds: shown.map(({ _id }) => _id),
    events: events.slice(0, EVENTS_MAX),
    isCut: events.length > EVENTS_MAX || lists.some((list) => list.isCut),
  };
}

export const tokenOf = internalQuery({
  args: { connectionId: v.id("googleConnections") },
  handler: async (ctx, { connectionId }): Promise<string | null> => {
    const connection = await ctx.db.get(connectionId);
    return connection?.state.kind === "live" ? connection.state.token : null;
  },
});

/** The connection Google was asked for with `token`, or `null` when it was cut, lost or made anew while Google was answering. */
async function askedConnection(ctx: QueryCtx, connectionId: Id<"googleConnections">, token: string) {
  const connection = await ctx.db.get(connectionId);
  return connection?.state.kind === "live" && connection.state.token === token ? connection : null;
}

/** Match the calendars kept to those Google has. The 소유자's choices stay. Answers with the ones shown. */
export const keepCalendars = internalMutation({
  args: {
    connectionId: v.id("googleConnections"),
    token: v.string(),
    calendars: v.array(foundCalendarValidator),
  },
  handler: async (ctx, { connectionId, token, calendars }): Promise<ShownCalendar[]> => {
    const connection = await askedConnection(ctx, connectionId, token);
    if (connection === null) {
      return [];
    }
    await ctx.db.patch(connectionId, { state: { kind: "live", token } });
    const unmatched = new Map((await calendarsOf(ctx, connectionId)).map((kept) => [kept.googleId, kept]));
    const shown: ShownCalendar[] = [];
    for (const { googleId, name, isPrimary, isSelected } of calendars) {
      const kept = unmatched.get(googleId);
      unmatched.delete(googleId);
      if (kept !== undefined && (kept.name !== name || kept.isPrimary !== isPrimary)) {
        await ctx.db.patch(kept._id, { name, isPrimary });
      }
      const row = { userId: connection.userId, connectionId, googleId, name, isPrimary, isShown: isSelected };
      const _id: Id<"googleCalendars"> = kept?._id ?? (await ctx.db.insert("googleCalendars", row));
      if (kept?.isShown ?? isSelected) {
        shown.push({ _id, googleId });
      }
    }
    // Their 일정 no longer show, and go as each page is read again.
    for (const { _id } of unmatched.values()) {
      await ctx.db.delete(_id);
    }
    return shown;
  },
});

export const keepPage = internalMutation({
  args: {
    connectionId: v.id("googleConnections"),
    token: v.string(),
    from: v.string(),
    askedAt: v.number(),
    calendarIds: v.array(v.id("googleCalendars")),
    events: v.array(googleEventValidator),
    isCut: v.boolean(),
  },
  handler: async (ctx, { connectionId, token, from, askedAt, ...read }) => {
    if ((await askedConnection(ctx, connectionId, token)) === null) {
      return;
    }
    const known = await pageOf(ctx, connectionId, from);
    // Asked again since, maybe for other calendars.
    if (known !== null && known.askedAt > askedAt) {
      return;
    }
    if (known === null) {
      await ctx.db.insert("googlePages", { connectionId, from, askedAt, ...read });
    } else {
      await ctx.db.patch(known._id, read);
    }
    const old = await ctx.db
      .query("googlePages")
      .withIndex("by_connection_and_asked", (q) =>
        q.eq("connectionId", connectionId).lt("askedAt", Date.now() - PAGE_RETENTION_MS),
      )
      .take(2);
    for (const { _id } of old) {
      await ctx.db.delete(_id);
    }
  },
});

/** Say why Google gave nothing. What was kept stays on show, and the next look asks again. */
export const keepTrouble = internalMutation({
  args: {
    connectionId: v.id("googleConnections"),
    token: v.string(),
    trouble: troubleValidator,
    from: v.optional(v.string()),
  },
  handler: async (ctx, { connectionId, token, trouble, from }) => {
    if ((await askedConnection(ctx, connectionId, token)) === null) {
      return;
    }
    await ctx.db.patch(connectionId, { state: trouble === "lost" ? { kind: "lost" } : { kind: "live", token, trouble } });
    const known = from === undefined ? null : await pageOf(ctx, connectionId, from);
    if (known !== null) {
      await ctx.db.patch(known._id, { askedAt: Date.now() - FRESH_MS });
    }
  },
});

export const isConnected = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }): Promise<boolean> =>
    (await ctx.db
      .query("googleConnections")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique()) !== null,
});

const REVOKE_WAITS_MS = [60_000, 60 * 60_000];

/** `token` is sealed: what a scheduled function is given can be read in the deployment's dashboard. */
export const revoke = internalAction({
  args: { userId: v.id("users"), token: v.string(), tries: v.number() },
  handler: async (ctx, { userId, token, tries }) => {
    const client = googleClient();
    // Google takes back all that the 사용자 allowed the client, which one connected again needs.
    if (client === null || (await ctx.runQuery(internal.googleJobs.isConnected, { userId }))) {
      return;
    }
    try {
      await revokeToken(client, await openToken(client, token));
    } catch (error) {
      const trouble = logTrouble("disconnecting", error);
      const wait = trouble === "unreachable" ? REVOKE_WAITS_MS[tries] : undefined;
      if (wait !== undefined) {
        await ctx.scheduler.runAfter(wait, internal.googleJobs.revoke, { userId, token, tries: tries + 1 });
      }
    }
  },
});

export const dropMorePages = internalMutation({
  args: { connectionId: v.id("googleConnections") },
  handler: async (ctx, { connectionId }) => await dropPages(ctx, connectionId),
});
