/**
 * What Google answers, as its documents say, over calendars made up here. It
 * takes no code, token or client but those it gave. `e2e/google.ts` serves it,
 * and `convex/googleCalendar.test.ts` puts it in the place of `fetch`.
 */

const SCOPES = [
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events.readonly",
];
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export const GOOGLE_CLIENT = { id: "e2e.apps.googleusercontent.com", secret: "GOCSPX-e2e-secret" };

type At = { date: string } | { dateTime: string };
export interface FakeEvent {
  summary?: string;
  start: At;
  end: At;
  /** It is on this many weeks in a row. */
  weeks?: number;
  [field: string]: unknown;
}

export interface FakeCalendar {
  id: string;
  summary: string;
  primary?: boolean;
  selected?: boolean;
  /** Its 일정 cannot be read. */
  isClosed?: boolean;
  events: FakeEvent[];
}

export interface Asked {
  method: string;
  url: string;
  authorization?: string;
  body?: string;
}

export interface Answered {
  status: number;
  body: unknown;
}

export class GoogleAnswers {
  calendars: FakeCalendar[] = [];
  /** What the 사용자 leaves ticked on Google's page. */
  granted = SCOPES;
  /** `down` answers nothing of use, `off` is a project without the Calendar API, and `overused` is one past its quota. */
  health: "well" | "down" | "off" | "overused" = "well";
  /** Every secret it gave out. None may ever be seen in the app. */
  readonly secrets: string[] = [];
  readonly revoked: string[] = [];
  /** The lists of 일정 asked for. */
  readonly lists: { calendar: string; params: URLSearchParams }[] = [];
  readonly #codes = new Map<string, string>();
  readonly #refresh = new Set<string>();
  readonly #access = new Set<string>();

  /** The 사용자 says yes, or no, on the page at `authorizeUrl`. Returns where Google sends the browser. */
  consent(authorizeUrl: string, isAllowed = true): string {
    const asked = new URL(authorizeUrl).searchParams;
    const isWhole =
      asked.get("client_id") === GOOGLE_CLIENT.id &&
      asked.get("response_type") === "code" &&
      asked.get("access_type") === "offline" &&
      asked.get("scope") === SCOPES.join(" ");
    if (!isWhole) {
      throw new Error(`Google would not show a page for ${authorizeUrl}`);
    }
    const back = new URL(asked.get("redirect_uri")!);
    back.searchParams.set("state", asked.get("state")!);
    if (isAllowed) {
      const code = this.#secret("4/code");
      this.#codes.set(code, back.origin + back.pathname);
      back.searchParams.set("code", code);
    } else {
      back.searchParams.set("error", "access_denied");
    }
    return back.toString();
  }

  /** The 사용자 takes the permission back in their Google account, or it ran out. */
  forgetTokens(): void {
    this.#refresh.clear();
    this.#access.clear();
  }

  answer({ method, url, authorization, body = "" }: Asked): Answered {
    if (this.health === "down") {
      return { status: 503, body: "<html>" };
    }
    const { pathname, searchParams } = new URL(url);
    if (method === "POST" && pathname === "/token") {
      return this.#token(new URLSearchParams(body));
    }
    if (method === "POST" && pathname === "/revoke") {
      return this.#revoke(new URLSearchParams(body).get("token") ?? "");
    }
    if (!this.#access.has(authorization?.replace("Bearer ", "") ?? "")) {
      return error(401, "authError");
    }
    if (this.health === "off") {
      return error(403, "accessNotConfigured");
    }
    if (this.health === "overused") {
      return error(403, "quotaExceeded");
    }
    if (pathname === "/calendar/v3/users/me/calendarList") {
      return { status: 200, body: { items: this.calendars.map(({ events: _, isClosed: __, ...calendar }) => calendar) } };
    }
    const id = /^\/calendar\/v3\/calendars\/([^/]+)\/events$/.exec(pathname)?.[1];
    const calendar = this.calendars.find((one) => one.id === decodeURIComponent(id ?? ""));
    if (calendar === undefined || calendar.isClosed) {
      return error(404, "notFound");
    }
    this.lists.push({ calendar: calendar.id, params: searchParams });
    return { status: 200, body: page(calendar.events, searchParams) };
  }

  #token(given: URLSearchParams): Answered {
    if (given.get("client_id") !== GOOGLE_CLIENT.id || given.get("client_secret") !== GOOGLE_CLIENT.secret) {
      return { status: 401, body: { error: "invalid_client" } };
    }
    const code = given.get("code") ?? "";
    if (given.get("grant_type") === "authorization_code") {
      if (this.#codes.get(code) !== given.get("redirect_uri")) {
        return { status: 400, body: { error: "invalid_grant" } };
      }
      this.#codes.delete(code);
      const refresh = this.#secret("1//refresh");
      this.#refresh.add(refresh);
      return { status: 200, body: { ...this.#accessAnswer(), refresh_token: refresh } };
    }
    if (!this.#refresh.has(given.get("refresh_token") ?? "")) {
      return { status: 400, body: { error: "invalid_grant" } };
    }
    return { status: 200, body: this.#accessAnswer() };
  }

  #accessAnswer() {
    const access = this.#secret("ya29.access");
    this.#access.add(access);
    return { access_token: access, expires_in: 3599, token_type: "Bearer", scope: this.granted.join(" ") };
  }

  #revoke(token: string): Answered {
    if (!this.#refresh.has(token)) {
      return { status: 400, body: { error: "invalid_token" } };
    }
    // All the 사용자 allowed the client goes with it.
    this.forgetTokens();
    this.revoked.push(token);
    return { status: 200, body: {} };
  }

  #secret(kind: string): string {
    const secret = `${kind}-${crypto.randomUUID()}`;
    this.secrets.push(secret);
    return secret;
  }
}

const error = (status: number, reason: string): Answered => ({
  status,
  body: { error: { code: status, errors: [{ reason }] } },
});

const startOf = (at: At): number => Date.parse("date" in at ? at.date : at.dateTime);
const PER_PAGE = 250;

function page(events: FakeEvent[], params: URLSearchParams) {
  const isSingle = params.get("singleEvents") === "true";
  const [min, max] = [Date.parse(params.get("timeMin")!), Date.parse(params.get("timeMax")!)];
  const within = events
    .flatMap(({ weeks = 1, ...event }) =>
      Array.from({ length: isSingle ? weeks : 1 }, (_, week) => ({
        status: "confirmed",
        ...event,
        start: later(event.start, week),
        end: later(event.end, week),
      })),
    )
    .filter(({ start, end }) => startOf(end) > min && startOf(start) < max)
    .sort((a, b) => startOf(a.start) - startOf(b.start));
  const from = Number(params.get("pageToken") ?? 0);
  const to = from + PER_PAGE;
  return { items: within.slice(from, to), ...(to < within.length && { nextPageToken: `${to}` }) };
}

function later(at: At, weeks: number): At {
  const moved = new Date(startOf(at) + weeks * WEEK_MS).toISOString();
  return "date" in at ? { date: moved.slice(0, 10) } : { dateTime: moved };
}
