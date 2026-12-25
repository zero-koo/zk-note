/// <reference types="vite/client" />
/**
 * The 구글 연결 (ADR-0049) from the app's side to Google's, with
 * `GoogleAnswers` in the place of Google.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type FakeEvent, GOOGLE_CLIENT, GoogleAnswers } from "../e2e/google-answers.ts";
import { api } from "./_generated/api.js";
import { agent, identityOf } from "./fixtures.test.ts";
import { FRESH_MS, REQUEST_MS } from "./googleCalendar.ts";

const SITE = "https://app.example";
const FROM = "2026-11-29";
const MINUTE = 60_000;

let google: GoogleAnswers;
let logged: unknown[][];
/** Done once, as Google is asked for a list of 일정. */
let whileAnswering: (() => Promise<void>) | null;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-14T00:00:00Z") });
  vi.stubEnv("SITE_URL", SITE);
  vi.stubEnv("CONVEX_SITE_URL", "https://backend.example");
  vi.stubEnv("GOOGLE_CALENDAR_CLIENT_ID", GOOGLE_CLIENT.id);
  vi.stubEnv("GOOGLE_CALENDAR_CLIENT_SECRET", GOOGLE_CLIENT.secret);
  google = new GoogleAnswers();
  google.calendars = [
    { id: "me@example.com", summary: "내 일정", primary: true, selected: true, events: [] },
    { id: "team@group.example", summary: "팀", selected: true, events: [] },
    { id: "holidays@group.example", summary: "공휴일", events: [] },
  ];
  whileAnswering = null;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const act = url.includes("/events?") ? whileAnswering : null;
    if (act !== null) {
      whileAnswering = null;
    }
    await act?.();
    const { status, body } = google.answer({
      method: init.method ?? "GET",
      url,
      authorization: new Headers(init.headers).get("Authorization") ?? undefined,
      body: String(init.body ?? ""),
    });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  });
  logged = [];
  const keep = (...args: unknown[]) => void logged.push(args);
  for (const level of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation(keep);
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const TABLES = ["googleConnections", "googleRequests", "googleCalendars", "googlePages"] as const;

async function setup() {
  const base = await agent();
  const { t, asMe, them } = base;
  /** What is due now, and not the 10 minutes a request is good for. */
  const settle = async () => {
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
  };
  /** Goes to Google and back. Returns where the browser lands. */
  const goAndCome = async ({ isAllowed = true, returnTo = "/auth/callback" } = {}) => {
    const back = new URL(google.consent(await asMe.mutation(api.googleCalendar.connect, { returnTo }), isAllowed));
    const response = await t.fetch(back.pathname + back.search, { method: "GET", redirect: "manual" });
    return { status: response.status, location: response.headers.get("Location") ?? "", back };
  };
  const ticketIn = (location: string) => new URL(location).searchParams.get("google")!;
  const connect = async (options?: { isAllowed?: boolean }) => {
    const { location } = await goAndCome(options);
    const result = await asMe.mutation(api.googleCalendar.finish, { ticket: ticketIn(location) });
    await settle();
    return result;
  };
  const status = () => asMe.query(api.googleCalendar.status, {});
  const look = async (from = FROM) => {
    await asMe.mutation(api.googleCalendar.look, { from });
    await settle();
  };
  const page = (from = FROM) => asMe.query(api.googleCalendar.page, { from });
  const titles = async (from = FROM) => (await page(from))?.events.map(({ title }) => title);
  const rows = () =>
    t.run(async (ctx) => {
      const all = await Promise.all(TABLES.map((table) => ctx.db.query(table).collect()));
      return Object.fromEntries(TABLES.map((table, i) => [table, all[i]]));
    });
  const tick = async (name: string, isShown: boolean) => {
    const calendar = (await status()).connection!.calendars.find((one) => one.name === name)!;
    await asMe.mutation(api.googleCalendar.show, { calendarId: calendar._id, isShown });
  };
  const asThem = t.withIdentity(identityOf(them));
  return { ...base, asThem, settle, goAndCome, ticketIn, connect, status, look, page, titles, rows, tick };
}

const event = (summary: string, start: FakeEvent["start"], end: FakeEvent["end"], more = {}): FakeEvent => ({
  summary,
  start,
  end,
  ...more,
});
const allDay = (summary: string, from: string, until: string, more = {}) =>
  event(summary, { date: from }, { date: until }, more);
const timed = (summary: string, from: string, to: string, more = {}) =>
  event(summary, { dateTime: from }, { dateTime: to }, more);

describe("connecting", () => {
  it("lists the calendars, showing those ticked in Google", async () => {
    const { connect, status } = await setup();
    expect(await status()).toEqual({ isAvailable: true, connection: null });

    expect(await connect()).toBe("connected");

    const { connection } = await status();
    expect(connection).toMatchObject({
      trouble: null,
      calendars: [
        { name: "내 일정", isPrimary: true, isShown: true },
        { name: "공휴일", isPrimary: false, isShown: false },
        { name: "팀", isPrimary: false, isShown: true },
      ],
    });
  });

  it("comes back to the app on the web, and to the listener on the desktop", async () => {
    const { goAndCome } = await setup();

    const web = new URL((await goAndCome()).location);
    const desktop = new URL((await goAndCome({ returnTo: "http://127.0.0.1:51234/callback" })).location);

    expect(web.origin + web.pathname).toBe(`${SITE}/auth/callback`);
    // Sign-in's own is `code`, and would be taken for one.
    expect([...web.searchParams.keys()]).toEqual(["google"]);
    expect(desktop.origin + desktop.pathname).toBe("http://127.0.0.1:51234/callback");
    expect([...desktop.searchParams.keys()]).toEqual(["code"]);
  });

  it("sends the browser nowhere but to the app", async () => {
    const { asMe } = await setup();
    await expect(asMe.mutation(api.googleCalendar.connect, { returnTo: "https://evil.example/callback" })).rejects.toThrow(
      /redirectTo/u,
    );
  });

  it("says why it did not when the 사용자 says no, or yes to a part", async () => {
    const { connect, status } = await setup();

    expect(await connect({ isAllowed: false })).toBe("denied");
    google.granted = google.granted.slice(0, 1);
    expect(await connect()).toBe("partial");
    google.health = "down";
    expect(await connect()).toBe("failed");
    expect((await status()).connection).toBeNull();
  });

  it("connects nothing for anyone but the 소유자 who asked, nor twice", async () => {
    const { asMe, asThem, goAndCome, ticketIn, rows } = await setup();
    const { location, back } = await goAndCome();
    const ticket = ticketIn(location);

    expect(await asThem.mutation(api.googleCalendar.finish, { ticket })).toBe("expired");
    // The secret Google saw is not the ticket.
    const state = back.searchParams.get("state")!;
    expect(await asMe.mutation(api.googleCalendar.finish, { ticket: state })).toBe("expired");
    expect((await rows()).googleConnections).toEqual([]);

    expect(await asMe.mutation(api.googleCalendar.finish, { ticket })).toBe("connected");
    expect(await asMe.mutation(api.googleCalendar.finish, { ticket })).toBe("expired");
  });

  it("takes one answer of Google's, and none to a question not asked", async () => {
    const { t, goAndCome } = await setup();
    const { back } = await goAndCome();

    const again = await t.fetch(back.pathname + back.search, { method: "GET" });
    const made = await t.fetch(`${back.pathname}?state=made-up&code=4/x`, { method: "GET" });

    expect([again.status, made.status]).toEqual([400, 400]);
  });

  it("forgets a request nobody came back for", async () => {
    const { asMe, t, settle, rows } = await setup();
    const url = await asMe.mutation(api.googleCalendar.connect, { returnTo: "/auth/callback" });
    vi.advanceTimersByTime(REQUEST_MS);
    await settle();

    expect((await rows()).googleRequests).toEqual([]);
    const back = new URL(google.consent(url));
    expect((await t.fetch(back.pathname + back.search, { method: "GET" })).status).toBe(400);
  });

  it("shows another 소유자 nothing of it", async () => {
    const { asThem, connect, status } = await setup();
    await connect();
    const { calendars } = (await status()).connection!;

    expect((await asThem.query(api.googleCalendar.status, {})).connection).toBeNull();
    expect(await asThem.query(api.googleCalendar.page, { from: FROM })).toBeNull();
    await expect(
      asThem.mutation(api.googleCalendar.show, { calendarId: calendars[0]._id, isShown: false }),
    ).rejects.toThrow();
  });
});

describe("the 일정 of six weeks", () => {
  it("are kept with the days or the moments they are on", async () => {
    google.calendars[0].events = [
      allDay("하루", "2026-12-14", "2026-12-15"),
      allDay("출장", "2026-12-30", "2027-01-03"),
      timed("회의", "2026-12-14T10:00:00+09:00", "2026-12-14T11:00:00+09:00"),
      timed("밤샘", "2026-12-15T22:00:00+09:00", "2026-12-16T02:00:00+09:00"),
    ];
    const { connect, look, page } = await setup();
    await connect();
    await look();

    expect(Object.fromEntries((await page())!.events.map(({ title, when }) => [title, when]))).toEqual({
      // Google's end is the day after the last.
      하루: { kind: "days", from: "2026-12-14", to: "2026-12-14" },
      출장: { kind: "days", from: "2026-12-30", to: "2027-01-02" },
      회의: { kind: "times", from: Date.parse("2026-12-14T01:00Z"), to: Date.parse("2026-12-14T02:00Z") },
      밤샘: { kind: "times", from: Date.parse("2026-12-15T13:00Z"), to: Date.parse("2026-12-15T17:00Z") },
    });
  });

  it("have a repeating one on each of its days", async () => {
    google.calendars[0].events = [allDay("분리수거", "2026-12-01", "2026-12-02", { weeks: 20 })];
    const { connect, look, page } = await setup();
    await connect();
    await look();

    expect((await page())!.events.map(({ when }) => when.from)).toEqual([
      "2026-12-01",
      "2026-12-08",
      "2026-12-15",
      "2026-12-22",
      "2026-12-29",
      "2027-01-05",
    ]);
  });

  it("reach the first and the last day in any time zone", async () => {
    google.calendars[0].events = [
      timed("첫날 새벽", "2026-11-29T00:00:00+14:00", "2026-11-29T01:00:00+14:00"),
      timed("끝날 밤", "2027-01-09T23:00:00-11:00", "2027-01-09T23:30:00-11:00"),
    ];
    const { connect, look, titles } = await setup();
    await connect();
    await look();

    expect(await titles()).toEqual(["첫날 새벽", "끝날 밤"]);
  });

  it("leave out what is no plan of the 사용자's, and links that are not Google's", async () => {
    const day = ["2026-12-14", "2026-12-15"] as const;
    google.calendars[0].events = [
      allDay("거절", ...day, { attendees: [{ self: true, responseStatus: "declined" }] }),
      allDay("취소", ...day, { status: "cancelled" }),
      allDay("집", ...day, { eventType: "workingLocation" }),
      allDay("수락", ...day, { htmlLink: "https://www.google.com/calendar/event?eid=1" }),
      allDay("  ", ...day, { htmlLink: "javascript://www.google.com/%0aalert(1)" }),
      allDay("밖", ...day, { htmlLink: "https://google.com.evil.example/" }),
    ];
    const { connect, look, page } = await setup();
    await connect();
    await look();

    expect((await page())!.events.map(({ title, url }) => [title, url])).toEqual([
      ["수락", "https://www.google.com/calendar/event?eid=1"],
      ["제목 없음", undefined],
      ["밖", undefined],
    ]);
  });

  it("come in full over several answers, up to what one document holds", async () => {
    const link = `https://www.google.com/calendar/event?eid=${"x".repeat(255)}`;
    const day = ["2026-12-14", "2026-12-15"] as const;
    const many = (count: number) => Array.from({ length: count }, () => allDay("가".repeat(300), ...day, { htmlLink: link }));
    google.calendars[0].events = many(600);
    const { connect, look, page, rows } = await setup();
    await connect();
    await look();
    expect(await page()).toMatchObject({ isCut: false, events: { length: 600 } });

    google.calendars[1].events = many(600);
    vi.advanceTimersByTime(FRESH_MS);
    await look();

    expect(await page()).toMatchObject({ isCut: true, events: { length: 1000 } });
    const [kept] = (await rows()).googlePages;
    expect(new TextEncoder().encode(JSON.stringify(kept)).length).toBeLessThan(1024 * 1024);
  });

  it("are those of the calendars ticked, at once for one taken off", async () => {
    google.calendars[0].events = [allDay("내 것", "2026-12-14", "2026-12-15")];
    google.calendars[1].events = [allDay("팀 것", "2026-12-14", "2026-12-15")];
    google.calendars[2].events = [allDay("성탄절", "2026-12-25", "2026-12-26")];
    const { connect, look, titles, tick } = await setup();
    await connect();
    await look();
    expect(await titles()).toEqual(["내 것", "팀 것"]);

    await tick("팀", false);
    expect(await titles()).toEqual(["내 것"]);

    await tick("공휴일", true);
    await look();
    expect(await titles()).toEqual(["내 것", "성탄절"]);
  });

  it("are those of the choice made last, though Google answers an earlier one later", async () => {
    google.calendars[0].events = [allDay("내 것", "2026-12-14", "2026-12-15")];
    google.calendars[2].events = [allDay("성탄절", "2026-12-25", "2026-12-26")];
    const { t, asMe, connect, titles, tick } = await setup();
    await connect();
    let answerFirst = () => {};
    const isAsked = new Promise<void>((asked) => {
      whileAnswering = () => {
        asked();
        return new Promise((resolve) => {
          answerFirst = resolve;
        });
      };
    });
    await asMe.mutation(api.googleCalendar.look, { from: FROM });
    vi.advanceTimersByTime(1);
    await isAsked;
    await tick("공휴일", true);
    await asMe.mutation(api.googleCalendar.look, { from: FROM });
    vi.advanceTimersByTime(1);
    await vi.waitFor(async () => expect(await titles()).toEqual(["내 것", "성탄절"]));

    answerFirst();
    await t.finishInProgressScheduledFunctions();
    expect(await titles()).toEqual(["내 것", "성탄절"]);
  });

  it("show though one of the calendars cannot be read", async () => {
    google.calendars[0].events = [allDay("내 것", "2026-12-14", "2026-12-15")];
    google.calendars[1].isClosed = true;
    const { connect, look, titles, status } = await setup();
    await connect();
    await look();

    expect(await titles()).toEqual(["내 것"]);
    expect((await status()).connection!.trouble).toBeNull();
  });

  it("never end a title in half an emoji", async () => {
    google.calendars[0].events = [allDay(`${"가".repeat(149)}🎂🎂`, "2026-12-14", "2026-12-15")];
    const { connect, look, titles } = await setup();
    await connect();
    await look();

    expect(await titles()).toEqual(["가".repeat(149)]);
  });

  it("are asked for again only once what is kept is old", async () => {
    const { connect, look } = await setup();
    await connect();
    await look();
    const asked = google.lists.length;

    vi.advanceTimersByTime(FRESH_MS - MINUTE);
    await look();
    expect(google.lists.length).toBe(asked);

    vi.advanceTimersByTime(MINUTE);
    await look();
    expect(google.lists.length).toBe(asked * 2);
  });

  it("go once nobody has looked at them for a month", async () => {
    const { connect, look, rows } = await setup();
    await connect();
    await look();
    vi.advanceTimersByTime(31 * 24 * 60 * MINUTE);
    await look("2026-12-27");

    expect((await rows()).googlePages).toMatchObject([{ from: "2026-12-27" }]);
  });

  it("stay for another month to be looked at after Google gave nothing", async () => {
    const { connect, look, rows } = await setup();
    await connect();
    await look();
    vi.advanceTimersByTime(FRESH_MS);
    google.health = "down";
    await look();
    google.health = "well";
    await look("2026-12-27");

    expect((await rows()).googlePages.map((page) => (page as { from: string }).from)).toContain(FROM);
  });

  it("go with a calendar no longer in Google", async () => {
    google.calendars[1].events = [allDay("팀 것", "2026-12-14", "2026-12-15")];
    const { connect, look, titles, status } = await setup();
    await connect();
    await look();
    google.calendars.splice(1, 1);
    vi.advanceTimersByTime(FRESH_MS);
    await look();

    expect(await titles()).toEqual([]);
    expect((await status()).connection!.calendars.map(({ name }) => name)).toEqual(["내 일정", "공휴일"]);
  });
});

describe("when Google gives nothing", () => {
  it("says the connection is lost, keeps what was known, and connects again with the choices made", async () => {
    google.calendars[0].events = [allDay("내 것", "2026-12-14", "2026-12-15")];
    const { connect, look, titles, status, tick, rows } = await setup();
    await connect();
    await tick("팀", false);
    await look();
    google.forgetTokens();
    vi.advanceTimersByTime(FRESH_MS);
    await look();

    expect((await status()).connection!.trouble).toBe("lost");
    expect(await titles()).toEqual(["내 것"]);
    expect((await rows()).googleConnections).toMatchObject([{ state: { kind: "lost" } }]);

    expect(await connect()).toBe("connected");
    await look();
    const { connection } = await status();
    expect(connection!.trouble).toBeNull();
    expect(connection!.calendars.filter(({ isShown }) => isShown).map(({ name }) => name)).toEqual(["내 일정"]);
  });

  it.each([
    ["down", "unreachable"],
    ["off", "refused"],
    ["overused", "unreachable"],
  ] as const)("says so when it is %s, and asks again at the next look", async (health, trouble) => {
    google.calendars[0].events = [allDay("내 것", "2026-12-14", "2026-12-15")];
    const { connect, look, titles, status } = await setup();
    await connect();
    google.health = health;
    await look();
    expect((await status()).connection!.trouble).toBe(trouble);

    google.health = "well";
    await look();
    expect((await status()).connection!.trouble).toBeNull();
    expect(await titles()).toEqual(["내 것"]);
  });

  it("is lost when the deployment's client is another", async () => {
    const { connect, look, status } = await setup();
    await connect();
    vi.stubEnv("GOOGLE_CALENDAR_CLIENT_SECRET", "GOCSPX-another");
    await look();
    expect((await status()).connection!.trouble).toBe("lost");
  });
});

describe("disconnecting", () => {
  it("deletes the token, the calendars and the 일정, and takes the permission back from Google", async () => {
    google.calendars[0].events = [allDay("내 것", "2026-12-14", "2026-12-15")];
    const { asMe, connect, look, settle, rows, status, page } = await setup();
    await connect();
    for (let month = 1; month <= 9; month++) {
      await look(`2026-0${month}-01`);
    }

    await asMe.mutation(api.googleCalendar.disconnect, {});
    await settle();
    await settle();

    const { googleConnections, googleCalendars, googlePages } = await rows();
    expect([googleConnections, googleCalendars, googlePages]).toEqual([[], [], []]);
    expect(google.revoked).toHaveLength(1);
    expect(await status()).toEqual({ isAvailable: true, connection: null });
    expect(await page()).toBeNull();
  });

  it("does not take back what was allowed again since", async () => {
    const { asMe, connect, settle, look, status } = await setup();
    await connect();
    google.health = "down";
    await asMe.mutation(api.googleCalendar.disconnect, {});
    await settle();
    google.health = "well";
    await connect();
    vi.advanceTimersByTime(MINUTE);
    await settle();
    await look();

    expect((await status()).connection!.trouble).toBeNull();
  });

  it("asks Google once more when it could not be reached", async () => {
    const { asMe, connect, settle } = await setup();
    await connect();
    google.health = "down";
    await asMe.mutation(api.googleCalendar.disconnect, {});
    await settle();
    google.health = "well";
    vi.advanceTimersByTime(MINUTE);
    await settle();

    expect(google.revoked).toHaveLength(1);
  });

  it("keeps nothing of what Google was still answering", async () => {
    google.calendars[0].events = [allDay("늦은 일정", "2026-12-14", "2026-12-15")];
    const { asMe, connect, look, settle, rows } = await setup();
    await connect();
    whileAnswering = async () => void (await asMe.mutation(api.googleCalendar.disconnect, {}));
    await look();
    await settle();

    const { googleConnections, googleCalendars, googlePages } = await rows();
    expect([googleConnections, googleCalendars, googlePages]).toEqual([[], [], []]);
  });

  it("nor of what the account connected before was still answering", async () => {
    google.calendars[0].events = [allDay("전 계정의 것", "2026-12-14", "2026-12-15")];
    const { asMe, connect, goAndCome, ticketIn, look, settle, titles } = await setup();
    await connect();
    const { location } = await goAndCome();
    whileAnswering = async () => {
      await asMe.mutation(api.googleCalendar.finish, { ticket: ticketIn(location) });
    };
    await look();
    await settle();

    expect(await titles()).toEqual([]);
  });
});

describe("the token", () => {
  it("is in no answer to the app or an agent, no log and no row", async () => {
    google.calendars[0].events = [allDay("내 것", "2026-12-14", "2026-12-15")];
    const { t, asMe, connect, look, settle, status, page, rows, rpc, goAndCome } = await setup();
    const { location } = await goAndCome();
    await connect();
    await look();
    const [connection] = (await rows()).googleConnections;
    const sealed = (connection as { state: { token: string } }).state.token;
    const answers = [location, await status(), await page()];
    for (const name of ["find_tasks", "find_notes", "list_projects"]) {
      answers.push(await rpc("tools/call", { name, arguments: {} }));
    }
    answers.push(await rpc("tools/list"));
    google.forgetTokens();
    vi.advanceTimersByTime(FRESH_MS);
    await look();
    await asMe.mutation(api.googleCalendar.disconnect, {});
    await settle();
    const scheduled = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());

    expect(logged).not.toEqual([]);
    const seen = JSON.stringify([answers, logged, scheduled, connection]);
    for (const secret of [...google.secrets, GOOGLE_CLIENT.secret]) {
      expect(seen).not.toContain(secret);
    }
    expect(JSON.stringify([answers, logged])).not.toContain(sealed);
  });

  it("goes to Google and no one else, whatever the deployment says", async () => {
    const { asMe } = await setup();
    vi.stubEnv("GOOGLE_CALENDAR_TEST_SERVER", "https://evil.example");
    const url = await asMe.mutation(api.googleCalendar.connect, { returnTo: "/auth/callback" });
    expect(new URL(url).origin).toBe("https://accounts.google.com");
  });
});

describe("a deployment without a client", () => {
  it("says it cannot be used, and fails at nothing the app asks unasked", async () => {
    vi.stubEnv("GOOGLE_CALENDAR_CLIENT_SECRET", "");
    const { status, page, look } = await setup();

    expect(await status()).toEqual({ isAvailable: false, connection: null });
    expect(await page()).toBeNull();
    await look();
    expect(logged).toEqual([]);
  });
});
