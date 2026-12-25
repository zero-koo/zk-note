// convex/googleEvent.ts
//
// A 구글 일정 as the app keeps it, read out of what Google answers (ADR-0049).
// Reference: https://developers.google.com/workspace/calendar/api/v3/reference/events

import { type Infer, v } from "convex/values";
import { addDays } from "./taskRepeat.ts";

/**
 * When it is. An all-day one has dates, the same wherever it is read, both ends
 * included. Any other has moments, which fall on days where the 사용자 is, so
 * the app says which.
 */
const whenValidator = v.union(
  v.object({ kind: v.literal("days"), from: v.string(), to: v.string() }),
  v.object({ kind: v.literal("times"), from: v.number(), to: v.number() }),
);

const fields = {
  title: v.string(),
  when: whenValidator,
  /** Its page in Google Calendar. */
  url: v.optional(v.string()),
};

export const googleEventValidator = v.object({ ...fields, calendarId: v.id("googleCalendars") });
export type GoogleEvent = Infer<typeof googleEventValidator>;

/** With `URL_MAX`, this keeps `EVENTS_MAX` of them within one document's 1 MiB. */
const TITLE_MAX = 150;
const URL_MAX = 300;
/** What cutting an emoji in two leaves, which the database does not take. */
const HALF_LETTER = /[\uD800-\uDBFF]$/u;
const UNTITLED = "제목 없음";

const DATE = /^\d{4}-\d{2}-\d{2}$/u;

/** One item of `events.list`, or `null` for what is no plan of the 사용자's: declined, canceled, or where they work. */
export function readEvent(item: unknown): Omit<GoogleEvent, "calendarId"> | null {
  const event = item as {
    status?: unknown;
    eventType?: unknown;
    summary?: unknown;
    htmlLink?: unknown;
    start?: { date?: unknown; dateTime?: unknown };
    end?: { date?: unknown; dateTime?: unknown };
    attendees?: { self?: unknown; responseStatus?: unknown }[];
  } | null;
  if (!event || event.status === "cancelled" || event.eventType === "workingLocation") {
    return null;
  }
  if (Array.isArray(event.attendees) && event.attendees.some((one) => one.self && one.responseStatus === "declined")) {
    return null;
  }
  const when = readWhen(event.start, event.end);
  if (when === null) {
    return null;
  }
  const title = typeof event.summary === "string" ? event.summary.trim().slice(0, TITLE_MAX).replace(HALF_LETTER, "") : "";
  return { title: title || UNTITLED, when, ...(isGoogleUrl(event.htmlLink) && { url: event.htmlLink }) };
}

function readWhen(
  start: { date?: unknown; dateTime?: unknown } | undefined,
  end: { date?: unknown; dateTime?: unknown } | undefined,
): GoogleEvent["when"] | null {
  if (typeof start?.date === "string" && typeof end?.date === "string") {
    if (!(DATE.test(start.date) && DATE.test(end.date))) {
      return null;
    }
    // Google's end is the day after the last.
    const last = addDays(end.date, -1);
    // biome-ignore lint/complexity/useMathMinMax: these are dates in text, which Math.max turns to NaN
    return { kind: "days", from: start.date, to: last < start.date ? start.date : last };
  }
  const from = Date.parse(String(start?.dateTime));
  const to = Date.parse(String(end?.dateTime));
  return Number.isNaN(from) || Number.isNaN(to) ? null : { kind: "times", from, to };
}

/** The app opens it, so it is only ever Google's own. */
function isGoogleUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > URL_MAX || !URL.canParse(value)) {
    return false;
  }
  const { protocol, hostname } = new URL(value);
  return protocol === "https:" && (hostname === "google.com" || hostname.endsWith(".google.com"));
}
