// convex/googleApi.ts
//
// What the app asks Google of the 사용자's calendars (ADR-0049). It only reads.
// The deployment names its client: `GOOGLE_CALENDAR_CLIENT_ID` and
// `GOOGLE_CALENDAR_CLIENT_SECRET`, apart from the one of sign-in. No token, no
// answer of Google's and no error that may quote either is ever logged.

import { type Infer, v } from "convex/values";
import { type GoogleEvent, readEvent } from "./googleEvent.ts";
import { addDays } from "./taskRepeat.ts";

/** The narrowest two that name the calendars and read what is in them. */
export const SCOPES = [
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events.readonly",
];

/** Where Google sends the browser back to. Its console has this address too. */
export const CALLBACK_PATH = "/google-calendar/callback";

const TIMEOUT_MS = 20_000;

/** The weeks a 캘린더 shows. */
const PAGE_DAYS = 42;

/** How many of the 사용자's calendars there can be, and how many 일정 of six weeks one page of them holds. */
export const CALENDARS_MAX = 100;
export const EVENTS_MAX = 1000;

export interface GoogleClient {
  id: string;
  secret: string;
  authorizeUrl: string;
  tokenUrl: string;
  revokeUrl: string;
  apiUrl: string;
}

/** The deployment's client, or `null` when it has none: then nothing here is ever called. */
export function googleClient(): GoogleClient | null {
  const id = process.env.GOOGLE_CALENDAR_CLIENT_ID?.trim() ?? "";
  const secret = process.env.GOOGLE_CALENDAR_CLIENT_SECRET?.trim() ?? "";
  if (id === "" || secret === "") {
    return null;
  }
  const test = testServer();
  return {
    id,
    secret,
    authorizeUrl: `${test ?? "https://accounts.google.com"}/o/oauth2/v2/auth`,
    tokenUrl: `${test ?? "https://oauth2.googleapis.com"}/token`,
    revokeUrl: `${test ?? "https://oauth2.googleapis.com"}/revoke`,
    apiUrl: `${test ?? "https://www.googleapis.com"}/calendar/v3`,
  };
}

const TEST_SERVER = /^http:\/\/127\.0\.0\.1:\d{1,5}$/u;

/**
 * What the browser tests put in Google's place. Only an address on the
 * backend's own machine counts, so on a cloud deployment tokens can go nowhere else.
 */
function testServer(): string | null {
  const given = process.env.GOOGLE_CALENDAR_TEST_SERVER ?? "";
  return TEST_SERVER.test(given) ? given : null;
}

/**
 * Why Google gave nothing.
 * - `lost`: it no longer takes the token. Only the 사용자 can connect again.
 * - `refused`: the client or its project is not set up. Only the owner of the deployment can.
 * - `unreachable`: it may work the next time.
 */
export const troubleValidator = v.union(v.literal("lost"), v.literal("refused"), v.literal("unreachable"));
export type Trouble = Infer<typeof troubleValidator>;

export class GoogleError extends Error {
  readonly trouble: Trouble;
  readonly status?: number;

  constructor(trouble: Trouble, status?: number) {
    super(`Google Calendar: ${trouble}`);
    this.trouble = trouble;
    this.status = status;
  }
}

const redirectUri = (): string => `${process.env.CONVEX_SITE_URL}${CALLBACK_PATH}`;

export function authorizationUrl(client: GoogleClient, state: string): string {
  const url = new URL(client.authorizeUrl);
  url.search = new URLSearchParams({
    client_id: client.id,
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: SCOPES.join(" "),
    // Without both Google gives a refresh token the first time only.
    access_type: "offline",
    prompt: "consent select_account",
    state,
  }).toString();
  return url.toString();
}

/** The refresh token `code` is good for, or `null` when the 사용자 left out one of `SCOPES`: Google lets them. */
export async function redeemCode(client: GoogleClient, code: string): Promise<string | null> {
  const answer = await askForToken(client, { grant_type: "authorization_code", code, redirect_uri: redirectUri() });
  const granted = String(answer.scope ?? "").split(" ");
  if (!SCOPES.every((scope) => granted.includes(scope))) {
    return null;
  }
  if (typeof answer.refresh_token !== "string") {
    throw new GoogleError("unreachable");
  }
  return answer.refresh_token;
}

/** An hour's access. It is never kept. */
export async function accessToken(client: GoogleClient, refreshToken: string): Promise<string> {
  const answer = await askForToken(client, { grant_type: "refresh_token", refresh_token: refreshToken });
  if (typeof answer.access_token !== "string") {
    throw new GoogleError("unreachable");
  }
  return answer.access_token;
}

async function askForToken(client: GoogleClient, params: Record<string, string>): Promise<Record<string, unknown>> {
  const { status, body } = await call(client.tokenUrl, {
    method: "POST",
    body: new URLSearchParams({ client_id: client.id, client_secret: client.secret, ...params }),
  });
  if (status === 200) {
    return body;
  }
  if (body.error === "invalid_grant") {
    throw new GoogleError("lost", status);
  }
  throw new GoogleError(isPassing(status) ? "unreachable" : "refused", status);
}

/** Have Google forget the connection too. One it has already forgotten is as good. */
export async function revokeToken(client: GoogleClient, refreshToken: string): Promise<void> {
  const { status } = await call(client.revokeUrl, { method: "POST", body: new URLSearchParams({ token: refreshToken }) });
  if (status !== 200 && status !== 400) {
    throw new GoogleError("unreachable", status);
  }
}

export const foundCalendarValidator = v.object({
  googleId: v.string(),
  name: v.string(),
  isPrimary: v.boolean(),
  /** Whether it is ticked in Google Calendar. */
  isSelected: v.boolean(),
});
export type FoundCalendar = Infer<typeof foundCalendarValidator>;

export async function listCalendars(client: GoogleClient, access: string): Promise<FoundCalendar[]> {
  const params = {
    maxResults: `${CALENDARS_MAX}`,
    // Of the others Google says only when they are busy.
    minAccessRole: "reader",
    fields: "items(id,summary,summaryOverride,primary,selected)",
  };
  const { items } = await read(client, access, "/users/me/calendarList", params);
  return (Array.isArray(items) ? items : []).flatMap((item) => {
    if (typeof item?.id !== "string") {
      return [];
    }
    const name = String(item.summaryOverride ?? item.summary ?? item.id);
    return [{ googleId: item.id, name, isPrimary: item.primary === true, isSelected: item.selected === true }];
  });
}

/** Of the six weeks from `from`, `EVENTS_MAX` or some more, and whether there are others still. */
export async function listEvents(
  client: GoogleClient,
  access: string,
  { googleId, from }: { googleId: string; from: string },
): Promise<{ events: Omit<GoogleEvent, "calendarId">[]; isCut: boolean }> {
  const events: Omit<GoogleEvent, "calendarId">[] = [];
  let pageToken: string | undefined;
  do {
    const page = await read(client, access, `/calendars/${encodeURIComponent(googleId)}/events`, {
      // A repeating one as each of its times.
      singleEvents: "true",
      orderBy: "startTime",
      // A day more on either side is the same days in any time zone.
      timeMin: `${addDays(from, -1)}T00:00:00Z`,
      timeMax: `${addDays(from, PAGE_DAYS + 1)}T00:00:00Z`,
      maxResults: `${EVENTS_MAX}`,
      // Of those invited, only the 사용자.
      maxAttendees: "1",
      fields: "items(status,eventType,summary,htmlLink,start,end,attendees(self,responseStatus)),nextPageToken",
      ...(pageToken !== undefined && { pageToken }),
    });
    for (const item of Array.isArray(page.items) ? page.items : []) {
      const event = readEvent(item);
      if (event !== null) {
        events.push(event);
      }
    }
    pageToken = typeof page.nextPageToken === "string" ? page.nextPageToken : undefined;
  } while (pageToken !== undefined && events.length < EVENTS_MAX);
  return { events, isCut: pageToken !== undefined };
}

async function read(client: GoogleClient, access: string, path: string, params: Record<string, string>) {
  const url = `${client.apiUrl}${path}?${new URLSearchParams(params)}`;
  const { status, body } = await call(url, { headers: { Authorization: `Bearer ${access}` } });
  if (status === 200) {
    return body;
  }
  if (status === 401) {
    throw new GoogleError("lost", status);
  }
  // 403 is also Google's word for too many calls.
  const { errors } = (body.error ?? {}) as { errors?: { reason?: string }[] };
  const isTooMany = errors?.some(({ reason }) => TOO_MANY.test(reason ?? "")) ?? false;
  throw new GoogleError(isPassing(status) || isTooMany ? "unreachable" : "refused", status);
}

const TOO_MANY = /(?:limit|quota)Exceeded$/iu;

const isPassing = (status: number): boolean => status === 408 || status === 429 || status >= 500;

async function call(url: string, init: RequestInit): Promise<{ status: number; body: Record<string, unknown> }> {
  const giveUp = new AbortController();
  const timer = setTimeout(() => giveUp.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, { ...init, signal: giveUp.signal });
    const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    return { status: response.status, body: body ?? {} };
  } catch {
    // biome-ignore lint/style/useErrorCause: `trouble` is all there is to tell, and a cause could quote what was sent.
    throw new GoogleError("unreachable");
  } finally {
    clearTimeout(timer);
  }
}

// The refresh token is kept sealed, as the database is copied out every day
// (ADR-0044). The key is made of the client's secret, which is not in it:
// Google takes the token from no one without that secret either.

const IV_BYTES = 12;

export async function sealToken(client: GoogleClient, token: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await sealingKey(client),
    new TextEncoder().encode(token),
  );
  return btoa(String.fromCharCode(...iv, ...new Uint8Array(sealed)));
}

/** `lost` when it was sealed with another secret: the token was another client's, and is no good for this one. */
export async function openToken(client: GoogleClient, sealed: string): Promise<string> {
  try {
    const bytes = Uint8Array.from(atob(sealed), (char) => char.charCodeAt(0));
    const iv = bytes.slice(0, IV_BYTES);
    const opened = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, await sealingKey(client), bytes.slice(IV_BYTES));
    return new TextDecoder().decode(opened);
  } catch {
    // biome-ignore lint/style/useErrorCause: `trouble` is all there is to tell, and a cause could quote what was sent.
    throw new GoogleError("lost");
  }
}

async function sealingKey({ secret }: GoogleClient): Promise<CryptoKey> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`zk-note google calendar ${secret}`));
  return await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
}
