/**
 * The ids of what was made on this device before the server gave it one
 * (ADR-0026). A 노트, 태스크, 첨부 or 습관 goes by a local id from the moment it is made:
 * in the URL, on the checkbox, in the block, in every edit that points at it. Once the server
 * has made it, its real id takes the place of that one everywhere.
 *
 * No local id may reach the server. An edit holding one waits for the edit
 * that makes the thing, and is then given the real id.
 */

import type { Id } from "../../../convex/_generated/dataModel.js";

const PREFIX = "local-";
const LOCAL_ID = /local-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gu;
const QUOTED = new RegExp(`"(${LOCAL_ID.source})"`, "gu");

/** The tables of what can be made here. */
export type MadeTable = "notes" | "tasks" | "attachments" | "habits";

export const newLocalId = <Table extends MadeTable>(): Id<Table> => `${PREFIX}${crypto.randomUUID()}` as Id<Table>;

export const isLocalId = (id: string): boolean => id.startsWith(PREFIX);

/** The server was to be asked for what it has not made yet. */
export class NotMadeError extends Error {}

/** The local ids anywhere in `text`, without repeats. */
export const localIdsIn = (text: string): string[] => (text.includes(PREFIX) ? [...new Set(text.match(LOCAL_ID) ?? [])] : []);

/** `json` with each local id in it replaced by what `idOf` says it goes by now, `null` for nothing. */
export const withIds = (json: string, idOf: (localId: string) => string | null): string =>
  json.includes(PREFIX) ? json.replace(QUOTED, (_, localId: string) => JSON.stringify(idOf(localId))) : json;

/** Real ids by the local ones they took the place of. */
export type Names = ReadonlyMap<string, string>;

/** `id`, or the real one that took its place. */
export const nameOf = <T extends string>(names: Names, id: T): T => (names.get(id) as T | undefined) ?? id;

const locals = new WeakMap<Names, ReadonlyMap<string, string>>();
/** What `id` stands for goes by this for as long as it is on screen, so that getting its real id draws nothing anew. */
export function keyOf(names: Names, id: string): string {
  let known = locals.get(names);
  if (!known) {
    known = new Map([...names].reverse().map(([local, real]) => [real, local]));
    locals.set(names, known);
  }
  return known.get(id) ?? id;
}
