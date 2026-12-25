/** The line of a 노트's or 프로젝트's menu that puts it in the 즐겨찾기, or takes it out. */
import type { ReactElement } from "react";
import { FAVORITE_LIMIT } from "../../../convex/limits";
import { useEditLock } from "~/lib/connection";
import { isLocalId } from "~/lib/drafts/names";
import { useNewIds } from "../drafts/new-ids";
import { Icon } from "../layout/icons";
import { DropdownMenuItem } from "../ui/dropdown-menu";
import { useFavorites, type FavoriteTarget } from "./use-favorites";

export function FavoriteItem({ target: shown }: { target: FavoriteTarget }): ReactElement {
  const { favorites = [], isOld, add, remove } = useFavorites();
  const { idOf } = useNewIds();
  const target = { ...shown, id: idOf(shown.id) } as FavoriteTarget;
  const isFavorite = favorites.some(({ id }) => id === target.id);
  const isFull = !isFavorite && favorites.length >= FAVORITE_LIMIT;
  return (
    <DropdownMenuItem
      disabled={isFull}
      title={isFull ? `즐겨찾기에는 ${FAVORITE_LIMIT}개까지 넣습니다` : undefined}
      onClick={() => (isFavorite ? remove(target.id) : add(target))}
      {...useEditLock(isOld || isLocalId(target.id))}
    >
      <Icon name="star" size={14} className="text-muted" />
      {isFavorite ? "즐겨찾기에서 빼기" : "즐겨찾기에 추가"}
    </DropdownMenuItem>
  );
}
