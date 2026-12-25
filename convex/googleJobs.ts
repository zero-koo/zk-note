// convex/googleJobs.ts
//
// What the 구글 연결 does with no 소유자 calling (ADR-0049): Google sending the
// browser back, and the calls to Google. The route finds the request by the
// secret in the address, and the rest are internal and are told which connection.

import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { httpAction, internalAction, internalMutation, internalQuery } from "./_generated/server";
import { LOOPBACK_CALLBACK_PATH } from "./authRedirect";
import {
  accessToken,
  EVENTS_MAX,
  GoogleError,
  googleClient,
  listCalendars,
  listEvents,
  openToken,
  redeemCode,
  revokeToken,
  sealToken,
  type GoogleClient,
  type Trouble,
} from "./googleApi";
import { calendarsOf, dropPages, pageOf } from "./googleCalendar";
import { googleEventValidator, type GoogleEvent } from "./googleEvent";
import { newSecret, sha256 } from "./tokenHash";

/** The six weeks a 캘린더 shows. */
const PAGE_DAYS = 42;

/** What nobody has looked at for this long is not worth keeping. */
const PAGE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

type Answer = NonNullable<Doc<"googleRequests">["answer"]>;

/** Sends the browser on to the app with a ticket for what Google said, good once. */
export const googleCallback = httpAction(async (ctx, request) => {
  const params = new URL(request.url).searchParams;
  const hash = await sha256(params.get("state") ?? "");
  if (!(await ctx.runQuery(internal.googleJobs.isAsked, { hash }))) return staleRequest();
  const answer = await readAnswer(params);
  const ticket = newSecret();
  const returnTo: string | null = await ctx.runMutation(internal.googleJobs.keepAnswer, {
    hash,
    ticketHash: await sha256(ticket),
    answer,
  });
  if (returnTo === null) return staleRequest();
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
  if (params.get("error") === "access_denied") return { kind: "denied" };
  const client = googleClient();
  const code = params.get("code");
  if (client === null || code === null) return { kind: "failed" };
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
    const request = await ctx.db
      .query("googleRequests")
      .withIndex("by_hash", (q) => q.eq("hash", hash))
      .unique();
    return request !== null && request.answer === undefined;
  },
});

export const keepAnswer = internalMutation({
  args: {
    hash: v.string(),
    ticketHash: v.string(),
    answer: v.union(
      v.object({ kind: v.literal("granted"), token: v.string() }),
      v.object({ kind: v.union(v.literal("denied"), v.literal("partial"), v.literal("failed")) }),
    ),
  },
  handler: async (ctx, { hash, ticketHash, answer }): Promise<string | null> => {
    const request = await ctx.db
      .query("googleRequests")
      .withIndex("by_hash", (q) => q.eq("hash", hash))
      .unique();
    if (request === null || request.answer !== undefined) return null;
    await ctx.db.patch(request._id, { hash: ticketHash, answer });
    return request.returnTo;
  },
});

export const dropRequest = internalMutation({
  args: { requestId: v.id("googleRequests") },
  handler: async (ctx, { requestId }) => {
    if ((await ctx.db.get(requestId)) !== null) await ctx.db.delete(requestId);
  },
});

/** Read from Google which calendars there are and, given `from`, what the ones shown hold in the six weeks from it. */
export const sync = internalAction({
  args: { connectionId: v.id("googleConnections"), from: v.optional(v.string()) },
  handler: async (ctx, { connectionId, from }): Promise<void> => {
    const client = googleClient();
    const token: string | null = await ctx.runQuery(internal.googleJobs.tokenOf, { connectionId });
    if (client === null || token === null) return;
    try {
      const access = await accessToken(client, await openToken(client, token));
      const calendars = await listCalendars(client, access);
      const shown: ShownCalendar[] = await ctx.runMutation(internal.googleJobs.keepCalendars, { connectionId, calendars });
      if (from === undefined) return;
      const page = await readPage(client, access, shown, from);
      await ctx.runMutation(internal.googleJobs.keepPage, { connectionId, from, ...page });
    } catch (error) {
      const trouble = logTrouble("reading", error);
      await ctx.runMutation(internal.googleJobs.keepTrouble, { connectionId, token, trouble, from });
    }
  },
});

type ShownCalendar = Pick<Doc<"googleCalendars">, "_id" | "googleId">;

async function readPage(client: GoogleClient, access: string, shown: ShownCalendar[], from: string) {
  const lists = await Promise.all(
    shown.map(async ({ _id, googleId }) => {
      const { events, isCut } = await listEvents(client, access, { googleId, from, days: PAGE_DAYS });
      return { events: events.map((event) => ({ ...event, calendarId: _id })), isCut };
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
  handler: async (ctx, { connectionId }): Promise<string | null> => (await ctx.db.get(connectionId))?.token ?? null,
});

/** Match the calendars kept to those Google has. The 소유자's choices stay. Answers with the ones shown. */
export const keepCalendars = internalMutation({
  args: {
    connectionId: v.id("googleConnections"),
    calendars: v.array(v.object({ googleId: v.string(), name: v.string(), isPrimary: v.boolean(), isSelected: v.boolean() })),
  },
  handler: async (ctx, { connectionId, calendars }): Promise<ShownCalendar[]> => {
    const connection = await ctx.db.get(connectionId);
    if (connection === null) return [];
    if (connection.trouble !== undefined) await ctx.db.patch(connectionId, { trouble: undefined });
    const gone = new Map((await calendarsOf(ctx, connectionId)).map((kept) => [kept.googleId, kept]));
    const shown: ShownCalendar[] = [];
    for (const { googleId, name, isPrimary, isSelected } of calendars) {
      const kept = gone.get(googleId);
      gone.delete(googleId);
      if (kept !== undefined && (kept.name !== name || kept.isPrimary !== isPrimary)) {
        await ctx.db.patch(kept._id, { name, isPrimary });
      }
      const row = { userId: connection.userId, connectionId, googleId, name, isPrimary, isShown: isSelected };
      const _id: Id<"googleCalendars"> = kept?._id ?? (await ctx.db.insert("googleCalendars", row));
      if (kept?.isShown ?? isSelected) shown.push({ _id, googleId });
    }
    for (const { _id } of gone.values()) await ctx.db.delete(_id);
    // What the ones gone held is in every page. The rest comes again as it is looked at.
    if (gone.size > 0) await dropPages(ctx, connectionId);
    return shown;
  },
});

export const keepPage = internalMutation({
  args: {
    connectionId: v.id("googleConnections"),
    from: v.string(),
    calendarIds: v.array(v.id("googleCalendars")),
    events: v.array(googleEventValidator),
    isCut: v.boolean(),
  },
  handler: async (ctx, { connectionId, from, ...read }) => {
    // Disconnected while Google was answering.
    if ((await ctx.db.get(connectionId)) === null) return;
    const known = await pageOf(ctx, connectionId, from);
    if (known !== null) await ctx.db.patch(known._id, read);
    else await ctx.db.insert("googlePages", { connectionId, from, askedAt: Date.now(), ...read });
    const old = await ctx.db
      .query("googlePages")
      .withIndex("by_connection_and_asked", (q) =>
        q.eq("connectionId", connectionId).lt("askedAt", Date.now() - PAGE_RETENTION_MS),
      )
      .take(2);
    for (const { _id } of old) await ctx.db.delete(_id);
  },
});

/** Say why Google gave nothing. What was kept stays on show, and the next look asks again. */
export const keepTrouble = internalMutation({
  args: {
    connectionId: v.id("googleConnections"),
    token: v.string(),
    trouble: v.union(v.literal("lost"), v.literal("refused"), v.literal("unreachable")),
    from: v.optional(v.string()),
  },
  handler: async (ctx, { connectionId, token, trouble, from }) => {
    const connection = await ctx.db.get(connectionId);
    // Connected again since, or gone.
    if (connection === null || connection.token !== token) return;
    await ctx.db.patch(connectionId, trouble === "lost" ? { token: undefined, trouble: undefined } : { trouble });
    const known = from === undefined ? null : await pageOf(ctx, connectionId, from);
    if (known !== null) await ctx.db.patch(known._id, { askedAt: 0 });
  },
});

const REVOKE_WAITS_MS = [60_000, 60 * 60_000];

/** `token` is sealed: what a scheduled function is given can be read in the deployment's dashboard. */
export const revoke = internalAction({
  args: { token: v.string(), tries: v.number() },
  handler: async (ctx, { token, tries }) => {
    const client = googleClient();
    if (client === null) return;
    try {
      await revokeToken(client, await openToken(client, token));
    } catch (error) {
      const trouble = logTrouble("disconnecting", error);
      const wait = trouble === "unreachable" ? REVOKE_WAITS_MS[tries] : undefined;
      if (wait !== undefined) await ctx.scheduler.runAfter(wait, internal.googleJobs.revoke, { token, tries: tries + 1 });
    }
  },
});

export const dropMorePages = internalMutation({
  args: { connectionId: v.id("googleConnections") },
  handler: async (ctx, { connectionId }) => await dropPages(ctx, connectionId),
});
