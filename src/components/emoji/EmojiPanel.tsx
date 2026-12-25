/**
 * All the emoji, by kind, to look through or to search. The last used come
 * first. Its search has the keyboard, and the arrows move among the emoji.
 */

import { type ComponentProps, memo, type ReactElement, useEffect, useId, useMemo, useRef, useState } from "react";
import { type Emoji, findEmojis } from "~/lib/emoji/emoji.ts";
import { recentEmojis, rememberEmoji } from "~/lib/emoji/recent.ts";
import { Icon } from "../layout/icons.tsx";
import { Spinner } from "../layout/loading.tsx";
import { FOCUS_RING } from "../layout/ui.ts";
import { Popover, PopoverContent } from "../ui/popover.tsx";
import { type ArrowKey, COLUMNS, moveInGrid } from "./grid.ts";
import { useEmojis } from "./use-emojis.ts";

interface PanelSection {
  name: string;
  emojis: readonly Emoji[];
}

const ARROWS: readonly string[] = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"] satisfies ArrowKey[];
const isArrow = (key: string): key is ArrowKey => ARROWS.includes(key);

export function EmojiPanel({
  anchor,
  onPick,
  onClose,
}: {
  anchor: ComponentProps<typeof PopoverContent>["anchor"];
  onPick: (char: string) => void;
  onClose: () => void;
}): ReactElement {
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [recent] = useState(recentEmojis);
  const { kinds, isLoading } = useEmojis(true);

  const all = useMemo<PanelSection[]>(() => {
    if (!kinds) {
      return [];
    }
    const byChar = new Map(kinds.flatMap(({ emojis }) => emojis).map((emoji) => [emoji.char, emoji]));
    const used = recent.flatMap((char) => byChar.get(char) ?? []);
    return used.length > 0 ? [{ name: "최근", emojis: used }, ...kinds] : kinds;
  }, [kinds, recent]);
  const isSearching = query.trim() !== "";
  const sections = useMemo<PanelSection[]>(() => {
    if (!(isSearching && kinds)) {
      return all;
    }
    const emojis = findEmojis(kinds, query, recent);
    return emojis.length > 0 ? [{ name: "찾은 이모지", emojis }] : [];
  }, [all, kinds, recent, query, isSearching]);
  const starts = sections.map((_, i) => sections.slice(0, i).reduce((sum, { emojis }) => sum + emojis.length, 0));

  const pick = (emoji: Emoji) => {
    rememberEmoji(emoji.char);
    onClose();
    onPick(emoji.char);
  };
  const latestPick = useRef(pick);
  latestPick.current = pick;
  const [pickLatest] = useState(() => (emoji: Emoji) => latestPick.current(emoji));

  const goTo = (at: number) => {
    setActive(at);
    document.querySelector(`[id="${id}-${at}"]`)?.scrollIntoView({ block: "nearest" });
  };
  useEffect(() => {
    if (list.current) {
      list.current.scrollTop = 0;
    }
  }, [query]);

  return (
    <Popover open={true} onOpenChange={(open) => !open && onClose()}>
      <PopoverContent anchor={anchor} align="start" finalFocus={false} aria-label="이모지 넣기" className="w-[320px]">
        <div className="flex h-[44px] shrink-0 items-center gap-[8px] border-b px-[14px] text-muted">
          <Icon name="search" />
          <input
            role="combobox"
            aria-label="이모지 찾기"
            aria-expanded={sections.length > 0}
            aria-controls={`${id}-list`}
            aria-activedescendant={sections.length > 0 ? `${id}-${active}` : undefined}
            placeholder="이모지 찾기"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) {
                return;
              }
              if (isArrow(e.key)) {
                e.preventDefault();
                const sizes = sections.map(({ emojis }) => emojis.length);
                if (sizes.length > 0) {
                  goTo(moveInGrid(sizes, active, e.key));
                }
              }
              if (e.key === "Enter") {
                e.preventDefault();
                const chosen = sections.flatMap(({ emojis }) => emojis)[active];
                if (chosen) {
                  pick(chosen);
                }
              }
            }}
            className="min-w-0 flex-1 bg-transparent text-foreground outline-hidden placeholder:text-subtle pointer-coarse:self-stretch"
          />
        </div>
        {!isSearching && all.length > 0 && (
          <fieldset aria-label="종류" className="flex min-w-auto shrink-0 justify-between overflow-x-auto border-b px-[4px]">
            {all.map(({ name }, i) => (
              <button
                key={name}
                type="button"
                // The search keeps the keyboard, so that the arrows go on from there.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setActive(starts[i]);
                  const section = list.current?.children[i] as HTMLElement | undefined;
                  if (list.current && section) {
                    list.current.scrollTop = section.offsetTop;
                  }
                }}
                className={`h-[32px] shrink-0 rounded-md px-[4px] text-[12px] text-muted hover:text-foreground pointer-coarse:h-[44px] pointer-coarse:min-w-[48px] ${FOCUS_RING}`}
              >
                {name}
              </button>
            ))}
          </fieldset>
        )}
        <div
          ref={list}
          id={`${id}-list`}
          role="listbox"
          aria-label="이모지"
          className="relative h-[min(288px,45dvh)] min-h-0 overflow-y-auto overscroll-contain px-[6px] pb-[6px] pointer-coarse:px-[5px] [--cell:36px] pointer-coarse:[--cell:44px]"
        >
          {isLoading ? <Spinner className="h-full" /> : null}
          {!isLoading && sections.length === 0 && (
            <p className="py-[24px] text-center text-[13px] text-subtle">
              {kinds ? "일치하는 이모지가 없습니다" : "이모지를 불러오지 못했습니다"}
            </p>
          )}
          {sections.map((section, i) => {
            const at = active - starts[i];
            return (
              <EmojiSection
                key={section.name}
                section={section}
                idFrom={starts[i]}
                idPrefix={id}
                active={at >= 0 && at < section.emojis.length ? at : null}
                onPick={pickLatest}
              />
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

const HEADING_PX = 28;

/** Memoized: an arrow key touches one or two of the sections, and there are some 1,900 emoji. */
const EmojiSection = memo(function Section({
  section: { name, emojis },
  idFrom,
  idPrefix,
  active,
  onPick,
}: {
  section: PanelSection;
  idFrom: number;
  idPrefix: string;
  /** Which of these the keyboard is on. */
  active: number | null;
  onPick: (emoji: Emoji) => void;
}): ReactElement {
  const rows = Math.ceil(emojis.length / COLUMNS);
  return (
    <fieldset
      aria-label={name}
      className="min-w-auto"
      // Those out of sight are not drawn, but keep their height.
      style={{ contentVisibility: "auto", containIntrinsicBlockSize: `calc(${HEADING_PX}px + ${rows} * var(--cell))` }}
    >
      <p
        aria-hidden="true"
        style={{ height: HEADING_PX }}
        className="sticky top-0 z-10 flex items-center bg-surface px-[8px] text-[11px] font-semibold text-subtle"
      >
        {name}
      </p>
      <div className="grid grid-cols-7">
        {emojis.map((emoji, i) => (
          <button
            key={emoji.char}
            id={`${idPrefix}-${idFrom + i}`}
            type="button"
            role="option"
            tabIndex={-1}
            aria-label={emoji.name}
            aria-selected={i === active}
            title={emoji.name}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(emoji)}
            className={`h-(--cell) scroll-mt-[28px] rounded-md text-[20px] leading-none ${i === active ? "bg-selected" : "hover:bg-hover"}`}
          >
            {emoji.char}
          </button>
        ))}
      </div>
    </fieldset>
  );
});
