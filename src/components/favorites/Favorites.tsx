/**
 * The 즐겨찾기 (zk-note#139): the 노트 and 프로젝트 kept at the top of the
 * sidebar, and of the 노트 and 프로젝트 tabs of a phone, in the order the
 * 사용자 put them. Nothing at all while there are none.
 */
import type { PointerEventHandler, ReactElement } from "react";
import { Link, useParams } from "@tanstack/react-router";
import { useEditLock } from "~/lib/connection";
import { useNewIds } from "../drafts/new-ids";
import { Icon } from "../layout/icons";
import { FOCUS_RING, ROW_MENU_TRIGGER, ROW_SELECTED } from "../layout/ui";
import { noteName } from "../notes/note-name";
import { ProjectIcon, WholeName } from "../projects/ProjectIcon";
import { useProjectOf } from "../projects/use-project-of";
import { SectionHeader } from "../sidebar/SectionHeader";
import { ShortList, useShownRow } from "../sidebar/ShortList";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { useFavoriteDrag } from "./use-favorite-drag";
import { useFavorites, type Favorite } from "./use-favorites";

export function Favorites({ className }: { className: string }): ReactElement | null {
  const { favorites = [], isOld, move, remove } = useFavorites();
  const { noteId, projectId } = useParams({ strict: false }) as { noteId?: string; projectId?: string };
  const { idOf, keyOf } = useNewIds();
  const shown = favorites.filter(({ isHidden }) => !isHidden);
  const { dragged, onPointerDown } = useFavoriteDrag(
    shown.map(({ id }) => id),
    move,
  );
  const lock = useEditLock(isOld);
  const activeId = noteId ? idOf(noteId) : projectId;
  if (shown.length === 0) return null;

  return (
    <nav aria-label="즐겨찾기" className={`shrink-0 ${className} ${dragged ? "**:cursor-grabbing" : ""}`}>
      <SectionHeader title="즐겨찾기" />
      <ShortList>
        <ul aria-label="즐겨찾기 목록">
          {shown.map((favorite, i) => {
            const { id } = favorite;
            const isLast = i === shown.length - 1;
            const beforeId = dragged?.drop?.beforeId;
            return (
              <Row
                key={keyOf(id)}
                favorite={favorite}
                isActive={id === activeId}
                isDragged={id === dragged?.id}
                dropLine={beforeId === id ? "above" : beforeId === null && isLast ? "below" : null}
                lock={lock}
                onPointerDown={lock.disabled ? undefined : (event) => onPointerDown(event, id)}
                onUp={i === 0 ? null : () => move(id, shown[i - 1].id)}
                onDown={isLast ? null : () => move(id, shown[i + 2]?.id ?? null)}
                onRemove={() => remove(id)}
              />
            );
          })}
        </ul>
      </ShortList>
    </nav>
  );
}

function Row({
  favorite,
  isActive,
  isDragged,
  dropLine,
  lock,
  onPointerDown,
  onUp,
  onDown,
  onRemove,
}: {
  favorite: Favorite;
  isActive: boolean;
  isDragged: boolean;
  /** Where the one being dragged would go. */
  dropLine: "above" | "below" | null;
  lock: ReturnType<typeof useEditLock>;
  onPointerDown: PointerEventHandler<HTMLLIElement> | undefined;
  /** Null at that end of the list. */
  onUp: (() => void) | null;
  onDown: (() => void) | null;
  onRemove: () => void;
}): ReactElement {
  const row = useShownRow(isActive);
  const colorOf = useProjectOf();
  const name = favorite.kind === "note" ? noteName(favorite.title, favorite.isDailyNote) : favorite.name;
  const link = {
    draggable: false,
    "aria-current": isActive ? ("page" as const) : undefined,
    className: `flex h-full min-w-0 flex-1 items-center gap-[8px] rounded-md ${FOCUS_RING}`,
  };

  return (
    <li
      ref={row}
      onPointerDown={onPointerDown}
      className={`group relative flex h-[28px] items-center gap-[8px] rounded-md px-[8px] whitespace-nowrap select-none hover:bg-hover pointer-coarse:h-[44px] pointer-coarse:pr-[11px] ${
        isActive ? ROW_SELECTED : ""
      } ${isDragged ? "opacity-40" : ""}`}
    >
      {dropLine && (
        <span
          data-slot="drop-line"
          className={`pointer-events-none absolute inset-x-0 h-[2px] rounded-full bg-accent ${dropLine === "above" ? "-top-[1px]" : "-bottom-[1px]"}`}
        />
      )}
      {favorite.kind === "note" ? (
        <Link to="/notes/$noteId" params={{ noteId: favorite.id }} {...link}>
          <Icon name={favorite.isDailyNote ? "calendar" : "file"} className="text-subtle" />
          <span className="truncate">{name}</span>
        </Link>
      ) : (
        <Link to="/projects/$projectId" params={{ projectId: favorite.id }} {...link}>
          <span className="flex w-[16px] shrink-0 justify-center">
            <ProjectIcon color={colorOf(favorite.id)?.color} />
          </span>
          <WholeName name={name} />
        </Link>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger aria-label={`즐겨찾기 ${name} 메뉴`} className={ROW_MENU_TRIGGER}>
          <Icon name="more" size={14} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem disabled={onUp === null} onClick={() => onUp?.()} {...lock}>
            <Icon name="arrowUp" size={14} className="text-muted" />
            위로 옮기기
          </DropdownMenuItem>
          <DropdownMenuItem disabled={onDown === null} onClick={() => onDown?.()} {...lock}>
            <Icon name="arrowDown" size={14} className="text-muted" />
            아래로 옮기기
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={onRemove} {...lock}>
            <Icon name="star" size={14} className="text-muted" />
            즐겨찾기에서 빼기
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}
