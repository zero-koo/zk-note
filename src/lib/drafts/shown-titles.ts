/**
 * Lays unsent 노트 titles over the query results that show titles, so a 노트
 * renamed offline is called the same everywhere (ADR-0026).
 *
 * `notes:get` is left as the server has it: only the 노트's own editor reads
 * it, and compares the two.
 */

import type { FunctionReturnType } from "convex/server";
import type { api } from "../../../convex/_generated/api";
import type { Overlay } from "../query-cache";

type Titles = ReadonlyMap<string, string>;

const withTitles = <T extends { title: string | null }>(items: T[], titles: Titles, idOf: (item: T) => string): T[] =>
  items.map((item) => {
    const title = titles.get(idOf(item));
    return title === undefined ? item : { ...item, title };
  });

const OVERLAYS: Record<string, (value: never, titles: Titles) => unknown> = {
  "tree:get": (value: FunctionReturnType<typeof api.tree.get>, titles) => ({
    ...value,
    notes: withTitles(value.notes, titles, (note) => note._id),
  }),
  "search:palette": (value: FunctionReturnType<typeof api.search.palette>, titles) => ({
    ...value,
    notes: withTitles(value.notes, titles, (note) => note._id),
  }),
  "notes:searchTitles": (value: FunctionReturnType<typeof api.notes.searchTitles>, titles) =>
    withTitles(value, titles, (note) => note._id),
  "notes:linkTargets": (value: FunctionReturnType<typeof api.notes.linkTargets>, titles) =>
    // A 노트 that is gone stays gone.
    withTitles(value, titles, (note) => (note.title === null ? "" : note.noteId)),
  "notes:backlinks": (value: NonNullable<FunctionReturnType<typeof api.notes.backlinks>>, titles) => ({
    ...value,
    links: withTitles(value.links, titles, (link) => link.noteId),
  }),
};

export function overlayTitles(titles: Titles): Overlay {
  return (name, value) => {
    const lay = OVERLAYS[name];
    if (titles.size === 0 || !lay || value === undefined || value === null) return value;
    return lay(value as never, titles) as typeof value;
  };
}
