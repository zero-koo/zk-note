/**
 * The 기한 said in the title of a 태스크 being made (zk-note#165): 「내일 회의」
 * is 회의, due tomorrow. A word is one only between spaces, so 「오늘의집」 has
 * none. A time right after the day is the 시각 of the 기한 (ADR-0054): 「내일
 * 오후 3시 회의」. One without a day is none. Dates are the 사용자's days as
 * `YYYY-MM-DD`.
 */
import { isTime } from "../../convex/dueTime.ts";
import { addDays, partsOf } from "../../convex/taskRepeat.ts";
import { known } from "./known.ts";

/** What a 태스크 being made is due. */
export interface NewDue {
  dueDate: string;
  dueTime?: string;
}
export interface DueInTitle extends NewDue {
  /** As it was written, with its time and its 까지. */
  word: string;
  /** The part of it that says the day, which it is told by: a time may be typed after it yet. */
  day: string;
  /** Where the word ends in the text. */
  end: number;
  /** The text without it. */
  title: string;
}

const WEEKDAYS = "일월화수목금토";
/** Written after a date: 「12월 30일 (수)」. */
const ITS_WEEKDAY = String.raw`\s?\([${WEEKDAYS}]\)`;
const DAYS_AHEAD: Record<string, number> = { 오늘: 0, 내일: 1, 모레: 2, 글피: 3 };
const WEEKS_AHEAD: Record<string, number> = { 이번: 0, 다음: 1, 다다음: 2 };

const PARTICLE = /(?:까지|에)$/u;
/** `way` where it stands between spaces. */
const between = (way: string) => new RegExp(`(?<before>^|\\s)(?:${way})(?:까지|에)?(?=\\s|$)`, "gu");

/** Each way a day is said, and the day it is on `today`. None for a day there is not, or one gone by. */
const SAID: readonly { as: RegExp; day: (parts: Record<string, string | undefined>, today: string) => string | undefined }[] =
  [
    {
      as: between(String.raw`(?:내일\s?(?=모레))?(?<near>오늘|내일|모레|글피)`),
      day: ({ near }, today) => addDays(today, DAYS_AHEAD[known(near, "the word of a day")]),
    },
    {
      as: between(String.raw`(?:(?<week>이번|다음|다다음)\s?주\s?|이번\s)?(?<weekday>[${WEEKDAYS}])요일`),
      day: ({ week, weekday }, today) => {
        const [now, wanted] = [partsOf(today).weekday, WEEKDAYS.indexOf(known(weekday, "the day of the week"))];
        return addDays(
          today,
          week === undefined ? (wanted - now + 7) % 7 || 7 : WEEKS_AHEAD[week] * 7 + sinceMonday(wanted) - sinceMonday(now),
        );
      },
    },
    {
      as: between(
        String.raw`(?:(?<year>[1-9]\d{3})년\s?|(?<sameYear>올해)\s|(?<nextYear>내년)\s)?(?<month>\d{1,2})월\s?(?<date>\d{1,2})일(?:${ITS_WEEKDAY}|\s[${WEEKDAYS}]요일)?`,
      ),
      day: ({ year, sameYear, nextYear, month, date }, today) => {
        const thisYear = Number(today.slice(0, 4));
        const said = year ? Number(year) : (sameYear && thisYear) || (nextYear && thisYear + 1);
        return said ? dayOf(said, Number(month), Number(date)) : comingDay(Number(month), Number(date), today);
      },
    },
    {
      as: between(String.raw`(?<month>\d{1,2})\/(?<date>\d{1,2})(?:${ITS_WEEKDAY})?`),
      day: ({ month, date }, today) => comingDay(Number(month), Number(date), today),
    },
    {
      as: between(String.raw`(?<count>\d{1,3})(?<unit>[일주])\s?[뒤후]`),
      day: ({ count, unit }, today) => addDays(today, Number(count) * (unit === "주" ? 7 : 1)),
    },
  ];

/** After a day, a time. One after 「내일까지」 is of something else. */
const TIME_AFTER =
  /^\s+(?:(?<noon>정오)|(?:(?<half>오전|새벽|아침|낮|오후|저녁|밤)\s?)?(?:(?<hour>\d{1,2})시(?:\s?(?:(?<minute>\d{1,2})분|(?<isHalfPast>반)))?|(?<clockHour>\d{1,2}):(?<clockMinute>\d{2})))(?:까지|에)?(?=\s|$)/u;
/** The hours of each part of a day. 「밤 12시」 is in none: it may be the end of the day or its beginning. */
const HOURS_OF: Record<string, [from: number, to: number]> = {
  새벽: [0, 6],
  오전: [0, 11],
  아침: [5, 11],
  낮: [11, 17],
  오후: [12, 23],
  저녁: [17, 23],
  밤: [18, 23],
};
/** 「3시」 is in the afternoon, and 「9시」 in the morning. */
const WAKING_HOURS: [from: number, to: number] = [7, 18];

/** The time said at the start of `text`, which goes on from a day. */
function timeAt(text: string): { dueTime: string; end: number } | undefined {
  const match = TIME_AFTER.exec(text);
  if (match === null) {
    return undefined;
  }
  const { noon, half, hour, minute, isHalfPast, clockHour, clockMinute } = match.groups ?? {};
  const said = noon ? "12" : known(hour ?? clockHour, "the hour of a time");
  const minutes = isHalfPast ? 30 : Number(minute ?? clockMinute ?? 0);
  const [from, to] = half ? HOURS_OF[half] : WAKING_HOURS;
  const asSaid = Number(said);
  const isOf24 = asSaid > 12 || (!half && said.startsWith("0"));
  const hours = (isOf24 ? [asSaid] : [asSaid % 12, (asSaid % 12) + 12]).find(
    (each) => (isOf24 && !half) || (each >= from && each <= to),
  );
  if (hours === undefined) {
    return undefined;
  }
  const pad = (n: number) => String(n).padStart(2, "0");
  const dueTime = `${pad(hours)}:${pad(minutes)}`;
  return isTime(dueTime) ? { dueTime, end: match[0].length } : undefined;
}

const sinceMonday = (weekday: number) => (weekday + 6) % 7;

function dayOf(year: number, month: number, date: number): string | undefined {
  const pad = (n: number) => String(n).padStart(2, "0");
  const isThere = month >= 1 && month <= 12 && date >= 1 && date <= partsOf(`${year}-${pad(month)}-01`).last;
  return isThere ? `${year}-${pad(month)}-${pad(date)}` : undefined;
}

/** The day this year, or next year once it has gone by. */
function comingDay(month: number, date: number, today: string): string | undefined {
  const year = Number(today.slice(0, 4));
  return [year, year + 1].map((each) => dayOf(each, month, date)).find((day) => day !== undefined && day >= today);
}

/** Before a day, what makes it another: 「매주 월요일」, 「지난 금요일」, 「둘째 주 목요일」, 「월요일부터 금요일까지」. */
const OTHER_BEFORE =
  /(?:^|\s)(?:매\s?주|격주로?|\d+년|\S+부터|매달|매월|매년|작년|내년|재작년|다음|(?:지난|저번|마지막|\S*째)(?:\s?[주달])?|\S*[~–-])$/u;
/** After one, what makes it no day to be done by: 「3월 2일 이후」, 「12월 30일 ~ 1월 2일」. */
const OTHER_AFTER = /^\s(?:(?:[뒤후전]|이후|이전|이내|동안|부터)(?:에|까지|로)?(?:\s|$)|[~–-])/u;

/** The days said in `text`, in order. */
function daysIn(text: string, today: string): DueInTitle[] {
  const days = SAID.flatMap(({ as, day }) =>
    [...text.matchAll(as)].flatMap((match) => {
      const { before, ...parts } = match.groups ?? {};
      const [start, end] = [match.index + before.length, match.index + match[0].length];
      const [ahead, behind] = [text.slice(0, start).trimEnd(), text.slice(end)];
      const dueDate = day(parts, today);
      if (dueDate === undefined || dueDate < today || OTHER_BEFORE.test(ahead) || OTHER_AFTER.test(behind)) {
        return [];
      }
      const said = PARTICLE.test(match[0]) ? undefined : timeAt(behind);
      // 「내일 3시 ~ 5시」 says when something is, and only the day of it is a 기한.
      const time = said && !OTHER_AFTER.test(behind.slice(said.end)) ? said : undefined;
      const wordEnd = end + (time?.end ?? 0);
      return [
        {
          ...{ word: text.slice(start, wordEnd), day: text.slice(start, end), start, end: wordEnd, dueDate },
          ...(time && { dueTime: time.dueTime }),
          title: `${ahead} ${text.slice(wordEnd).trimStart()}`.trim(),
        },
      ];
    }),
  ).sort((a, b) => a.start - b.start);
  // The 수요일 of 「12월 30일 수요일」 is no day of its own.
  return days.filter(({ end }, i) => !days.slice(0, i).some((earlier) => earlier.end >= end));
}

/** What says a day in `text`, without its time: all of them wanted as typed, or the next would take the place of the first. */
export const dueWords = (text: string, today: string): string[] => daysIn(text, today).map(({ day }) => day);

/** Those still in `text`. One typed anew is a day again. */
export function stillAsTyped(asTyped: readonly string[], text: string, today: string): readonly string[] {
  const left = asTyped.length > 0 ? dueWords(text, today) : [];
  return asTyped.filter((word) => left.includes(word));
}

/**
 * The 기한 said first in `text`, but for the words the 사용자 wants `asTyped`.
 * None when that is all there is: a 태스크 needs a title.
 */
export const dueIn = (text: string, today: string, asTyped: readonly string[] = []): DueInTitle | undefined =>
  daysIn(text, today).find(({ day, title }) => title !== "" && !asTyped.includes(day));
