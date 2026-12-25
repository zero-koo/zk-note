/**
 * How the 태스크 page words its 타임라인 (ADR-0018): when a line happened,
 * and what a status change did.
 */
import { localDate } from "~/lib/local-date.ts";
import type { ClosedReason, Status } from "../../../convex/taskStatus.ts";
import { CANCELED_REASON_LABEL, STATUS_LABEL } from "./labels.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "방금", "5분 전", "3시간 전", "2일 전", then the date: "12월 3일", "2025년 12월 3일" in another year. */
export function relativeTime(at: number, now: number): string {
  const ago = Math.max(0, now - at);
  if (ago < MINUTE) {
    return "방금";
  }
  if (ago < HOUR) {
    return `${Math.floor(ago / MINUTE)}분 전`;
  }
  if (ago < DAY) {
    return `${Math.floor(ago / HOUR)}시간 전`;
  }
  if (ago < 7 * DAY) {
    return `${Math.floor(ago / DAY)}일 전`;
  }
  return dayOf(at, now);
}

/** "12월 3일", "2025년 12월 3일" in another year. */
export function dayOf(at: number, now: number): string {
  const date = new Date(at);
  const day = `${date.getMonth() + 1}월 ${date.getDate()}일`;
  return date.getFullYear() === new Date(now).getFullYear() ? day : `${date.getFullYear()}년 ${day}`;
}

/** "19:05". */
export function clock(at: number): string {
  const date = new Date(at);
  return [date.getHours(), date.getMinutes()].map((n) => String(n).padStart(2, "0")).join(":");
}

/** "오늘 19:05", "12월 3일 19:05". */
export function dayAndClock(at: number, now: number): string {
  const day = localDate(new Date(at)) === localDate(new Date(now)) ? "오늘" : dayOf(at, now);
  return `${day} ${clock(at)}`;
}

/** "2026년 12월 21일 19:05", for where the relative time is not enough. */
export function absoluteTime(at: number): string {
  const date = new Date(at);
  return `${date.getFullYear()}년 ${date.getMonth() + 1}월 ${date.getDate()}일 ${clock(at)}`;
}

/** 안 하기로 함 says why when it was a 중복. */
export function closedLabel(status: Status, closedReason: ClosedReason | undefined): string {
  return status === "canceled" && closedReason === "duplicate" ? CANCELED_REASON_LABEL.duplicate : STATUS_LABEL[status];
}

/** "상태를 진행 중 → 완료로 바꿈". */
export function statusChangeText(from: Status, to: Status, closedReason?: ClosedReason): string {
  return `상태를 ${STATUS_LABEL[from]} → ${withRo(closedLabel(to, closedReason))} 바꿈`;
}

const HANGUL_FIRST = 0xac_00;
const HANGUL_COUNT = 11_172;
const FINALS = 28;
const RIEUL = 8;

/** The word with 로 or 으로, as its last syllable takes. */
export function withRo(word: string): string {
  const code = word.charCodeAt(word.length - 1) - HANGUL_FIRST;
  if (code < 0 || code >= HANGUL_COUNT) {
    return `${word}(으)로`;
  }
  const final = code % FINALS;
  return `${word}${final === 0 || final === RIEUL ? "로" : "으로"}`;
}
