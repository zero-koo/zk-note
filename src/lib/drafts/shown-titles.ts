/**
 * Lays unsent 노트 titles over the query results that show titles, so a 노트
 * renamed offline is called the same everywhere (ADR-0026).
 *
 * `notes:get` is left as the server has it: only the 노트's own editor reads
 * it, and compares the two.
 */

import { getFunctionName, type FunctionReference, type FunctionReturnType } from "convex/server";
import { api } from "../../../convex/_generated/api";
import type { Overlay } from "../query-cache";

type Titles = ReadonlyMap<string, string>;

const withTitles = <T extends { title: string | null }>(items: T[], titles: Titles, idOf: (item: T) => string): T[] =>
  items.map((item) => {
    const title = titles.get(idOf(item));
    return title === undefined ? item : { ...item, title };
  });

const byId = (note: { _id: string }) => note._id;

/** What to do with the results of each query that shows titles, by its name. */
const OVERLAYS = new Map([
  lay(api.tree.get, (tree, titles) => ({ ...tree, notes: withTitles(tree.notes, titles, byId) })),
  lay(api.search.palette, (found, titles) => ({ ...found, notes: withTitles(found.notes, titles, byId) })),
  lay(api.notes.searchTitles, (notes, titles) => withTitles(notes, titles, byId)),
  lay(api.notes.trashed, (notes, titles) => withTitles(notes, titles, byId)),
  lay(api.notes.linkTargets, (targets, titles) =>
    targets.map((target) => {
      const isGone = target.title === null;
      return isGone ? target : withTitles([target], titles, ({ noteId }) => noteId)[0];
    }),
  ),
  lay(api.notes.backlinks, (found, titles) => ({
    ...found,
    links: withTitles(found.links, titles, ({ noteId }) => noteId),
  })),
]);

function lay<Q extends FunctionReference<"query">>(
  query: Q,
  overlay: (value: NonNullable<FunctionReturnType<Q>>, titles: Titles) => FunctionReturnType<Q>,
): [string, (value: unknown, titles: Titles) => unknown] {
  return [getFunctionName(query), (value, titles) => overlay(value as NonNullable<FunctionReturnType<Q>>, titles)];
}

export function overlayTitles(titles: Titles): Overlay {
  return (name, value) => {
    const overlay = OVERLAYS.get(name);
    if (titles.size === 0 || !overlay || value === undefined || value === null) return value;
    return overlay(value, titles) as typeof value;
  };
}
