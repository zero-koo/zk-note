/**
 * The list that opens as `:` and a name are typed, in the editor or in a
 * field. What is typed in keeps focus and hands it the keys, through
 * `source`; while 한글 is being composed it takes none, so Enter finishes the
 * syllable instead of picking.
 */

import { type ReactElement, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import { type Emoji, findEmojis } from "~/lib/emoji/emoji.ts";
import { recentEmojis, rememberEmoji } from "~/lib/emoji/recent.ts";
import { Spinner } from "../layout/loading.tsx";
import { Popover, PopoverContent } from "../ui/popover.tsx";
import { useEmojis } from "./use-emojis.ts";

const SHOWN = 8;

export interface EmojiSession {
  /** What follows the `:`. The list shows once there is something. */
  query: string;
  /** What the list hangs from. Null while it is not drawn. */
  rect: () => DOMRect | null;
  choose: (char: string) => void;
  close: () => void;
}

/** What is typed in: a field, or an editor by `createEmojiBridge`. */
export interface EmojiSource {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => EmojiSession | null;
  handleKeys: (handler: ((event: KeyboardEvent) => boolean) | null) => void;
}

export function EmojiList({ source }: { source: EmojiSource }): ReactElement | null {
  const session = useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot);
  const query = session?.query ?? "";
  const { kinds, isLoading } = useEmojis(session !== null);
  const found = useMemo(() => (kinds ? findEmojis(kinds, query, recentEmojis()).slice(0, SHOWN) : []), [kinds, query]);
  const [active, setActive] = useState(0);
  useEffect(() => setActive(0), [found]);

  const rect = session?.rect() ?? null;
  const isShown = query !== "" && rect !== null && (isLoading || found.length > 0);

  const choose = (emoji: Emoji) => {
    rememberEmoji(emoji.char);
    session?.choose(emoji.char);
  };

  const onKey = (event: KeyboardEvent): boolean => {
    if (event.isComposing) {
      return false;
    }
    const isChoosing = event.key === "Enter" || event.key === "Tab";
    if (event.key === "Escape") {
      session?.close();
      return true;
    }
    // WebKit sends the Enter that ends a composition after it has ended, marked only by this code.
    if (event.keyCode === 229) {
      return isChoosing;
    }
    // Pressed before the names are read, it would break the line off or save the field.
    if (isLoading) {
      return isChoosing;
    }
    if (event.key === "ArrowDown") {
      setActive((active + 1) % found.length);
    } else if (event.key === "ArrowUp") {
      setActive((active - 1 + found.length) % found.length);
    } else if (isChoosing) {
      choose(found[active] ?? found[0]);
    } else {
      return false;
    }
    return true;
  };
  useLayoutEffect(() => {
    source.handleKeys(isShown ? onKey : null);
    return () => source.handleKeys(null);
  });

  if (!isShown) {
    return null;
  }
  return (
    <Popover open={true} onOpenChange={(open) => !open && session?.close()}>
      <PopoverContent
        anchor={{ getBoundingClientRect: () => session?.rect() ?? rect }}
        align="start"
        initialFocus={false}
        finalFocus={false}
        className="w-[248px] p-[6px]"
      >
        <div role="listbox" aria-label="이모지" className="overflow-y-auto">
          {isLoading ? <Spinner className="h-[32px]" /> : null}
          {found.map((emoji, i) => (
            <button
              key={emoji.char}
              type="button"
              role="option"
              aria-selected={i === active}
              className={`flex h-[32px] w-full items-center gap-[10px] rounded-md px-[8px] text-left pointer-coarse:h-[44px] ${
                i === active ? "bg-hover" : ""
              }`}
              onPointerMove={() => setActive(i)}
              // Keep focus where the emoji goes.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(emoji)}
            >
              <span aria-hidden="true" className="w-[20px] shrink-0 text-center text-[16px] leading-none">
                {emoji.char}
              </span>
              <span className="min-w-0 truncate">{emoji.name}</span>
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
