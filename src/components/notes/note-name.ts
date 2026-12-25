import { NEW_NOTE_TITLE } from "~/lib/note-title.ts";
import { isDate } from "../calendar/month.ts";
import { dayTitle } from "../sidebar/day-label.ts";

/**
 * What a 노트 is called on screen. A 데일리 노트 is stored under its date
 * (YYYY-MM-DD), which links, search and exports go by, and reads as a day. One
 * renamed before its title became fixed reads as it was named.
 */
export function noteName(title: string, isDailyNote: boolean): string {
  return isDailyNote && isDate(title) ? dayTitle(title) : title || NEW_NOTE_TITLE;
}
