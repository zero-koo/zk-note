/**
 * The 즐겨찾기 and what changes them, shown at once. The outbox does not hold
 * these (ADR-0026): with the connection lost Convex sends them once it is
 * back, and in an app opened without it they are locked.
 */

import type { OptimisticLocalStore } from "convex/browser";
import { useMutation } from "convex/react";
import { noop } from "~/lib/noop.ts";
import { useQueryResult } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Favorite } from "../../../convex/favorites.ts";
import { reordered } from "../../../convex/reorder.ts";

export type FavoriteId = Favorite["id"];
/** What is on screen, and so not hidden. */
export type FavoriteTarget = Favorite extends infer Kind ? (Kind extends Favorite ? Omit<Kind, "isHidden"> : never) : never;

const idOf = ({ id }: Favorite) => id;

export function useFavorites() {
  const { value: favorites, isFromDevice } = useQueryResult(api.favorites.list, {});
  const add = useMutation(api.favorites.add);
  const remove = useMutation(api.favorites.remove);
  const move = useMutation(api.favorites.move);
  return {
    /** The hidden ones too. */
    favorites,
    /** They are not what the server says they are now. */
    isOld: isFromDevice || favorites === undefined,
    add: (target: FavoriteTarget) =>
      void add
        .withOptimisticUpdate((store) =>
          show(store, (all) => (all.some(({ id }) => id === target.id) ? all : [...all, { ...target, isHidden: false }])),
        )({ targetId: target.id })
        .catch(noop),
    remove: (targetId: FavoriteId) =>
      void remove
        .withOptimisticUpdate((store) => show(store, (all) => all.filter(({ id }) => id !== targetId)))({ targetId })
        .catch(noop),
    /** To before `beforeId`, or last. */
    move: (targetId: FavoriteId, beforeId: FavoriteId | null) =>
      void move
        .withOptimisticUpdate((store) => show(store, (all) => reordered(all, idOf, targetId, beforeId)))({
          targetId,
          beforeId,
        })
        .catch(noop),
  };
}

function show(store: OptimisticLocalStore, change: (favorites: Favorite[]) => Favorite[]): void {
  const favorites = store.getQuery(api.favorites.list, {});
  if (favorites) {
    store.setQuery(api.favorites.list, {}, change(favorites));
  }
}
