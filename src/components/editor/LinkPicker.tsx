/**
 * The list that opens when `[[` is typed: the 소유자's 노트, matched by
 * title, to link to, and last a new one by the name typed. The suggestion plugin tells this component what is
 * typed and where; this component owns the list and the keys that move in it.
 */

import { useDrafts } from "../drafts/DraftsProvider";
import { useNewIds } from "../drafts/new-ids";
import { useEffect, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactElement } from "react";
import { api } from "../../../convex/_generated/api";
import { LINK_PICKER_LIMIT } from "../../../convex/limits";
import type { LinkCandidate } from "~/lib/editor/wiki-link";
import { useConnection } from "~/lib/connection";
import { useQuery, useSearchQuery } from "~/lib/query-cache";
import { Icon } from "../layout/icons";
import { Spinner } from "../layout/loading";
import { Popover, PopoverContent } from "../ui/popover";
import { createSuggestionBridge } from "./suggestion-bridge";

interface PickerSession {
  query: string;
  /** Where the typed text is, wherever its line has moved to. Null while it is not drawn. */
  rect: () => DOMRect | null;
  choose: (note: LinkCandidate) => void;
}

export const createLinkPicker = () =>
  createSuggestionBridge<LinkCandidate, PickerSession>((props) => ({
    query: props.query,
    rect: () => props.clientRect?.() ?? null,
    choose: (note) => props.command(note),
  }));

export type LinkPickerBridge = ReturnType<typeof createLinkPicker>;

/** 노트 titled just as typed come first. */
const exactFirst = (notes: LinkCandidate[], title: string) => [
  ...notes.filter((note) => note.title === title),
  ...notes.filter((note) => note.title !== title),
];

/** The 노트 whose title matches. Out of the server's reach, those of the tree this device kept. */
function useCandidates(query: string | null): LinkCandidate[] | undefined {
  const { isOffline } = useConnection();
  const found = useSearchQuery(api.notes.searchTitles, query);
  const tree = useQuery(api.tree.get, isOffline && query !== null ? {} : "skip");
  const title = query?.trim() ?? "";
  if (found) return exactFirst(found, title);
  const isMatch = (note: LinkCandidate) => note.title.toLowerCase().includes(title.toLowerCase());
  return tree && exactFirst(tree.notes.filter(isMatch), title).slice(0, LINK_PICKER_LIMIT);
}

const optionLook = (isActive: boolean) =>
  `block w-full truncate px-3 py-1.5 pointer-coarse:min-h-[44px] text-left ${isActive ? "bg-accent-subtle" : "hover:bg-hover"}`;

export function LinkPicker({ bridge }: { bridge: LinkPickerBridge }): ReactElement | null {
  const { keyOf } = useNewIds();
  const { outbox } = useDrafts();
  const session = useSyncExternalStore(bridge.subscribe, bridge.getSnapshot, bridge.getSnapshot);
  const results = useCandidates(session?.query ?? null);
  const [active, setActive] = useState(0);
  const { isOffline } = useConnection();
  // A new 노트 is offered once it is known what there is already.
  const isLooking = results === undefined && !isOffline;
  const newTitle = isLooking ? "" : (session?.query.trim() ?? "");
  const count = (results?.length ?? 0) + (newTitle ? 1 : 0);

  useEffect(() => setActive(0), [session?.query]);

  const choose = (index: number) => {
    const note = results?.[index] ?? { _id: outbox.makeNote(newTitle, null), title: newTitle };
    session?.choose(note);
  };

  const latest = useRef({ isLooking, count, active, choose });
  latest.current = { isLooking, count, active, choose };

  useEffect(() => {
    bridge.handleKeys((event) => {
      const { isLooking, count, active, choose } = latest.current;
      const isChoosing = event.key === "Enter" || event.key === "Tab";
      // Pressed before the list has come, it would break the line off in the middle of the name.
      if (isLooking) return isChoosing;
      if (count === 0) return false;
      if (event.key === "ArrowDown") {
        setActive((active + 1) % count);
        return true;
      }
      if (event.key === "ArrowUp") {
        setActive((active - 1 + count) % count);
        return true;
      }
      if (isChoosing) choose(active);
      return isChoosing;
    });
    return () => bridge.handleKeys(null);
  }, [bridge]);

  const rect = session?.rect();
  if (!session || !rect) return null;

  const option = (index: number) => ({
    type: "button" as const,
    role: "option",
    "aria-selected": index === active,
    // Keep focus in the editor so the command lands at the caret.
    onMouseDown: (e: MouseEvent) => e.preventDefault(),
    onClick: () => choose(index),
  });

  return (
    <Popover open>
      <PopoverContent
        anchor={{ getBoundingClientRect: () => session.rect() ?? rect }}
        align="start"
        initialFocus={false}
        finalFocus={false}
        className="w-auto max-w-96 min-w-64 rounded-md border-border text-sm"
      >
        <div role="listbox" aria-label="링크할 노트" className="overflow-y-auto">
          {isLooking ? (
            <Spinner className="h-[36px]" />
          ) : results === undefined ? (
            <p className="px-3 py-2 text-muted">연결되면 찾습니다</p>
          ) : (
            results.length === 0 && <p className="px-3 py-2 text-muted">일치하는 노트가 없습니다</p>
          )}
          {results?.map((note, i) => (
            <button key={keyOf(note._id)} {...option(i)} className={optionLook(i === active)}>
              {note.title || "제목 없음"}
            </button>
          ))}
          {newTitle && (
            <button {...option(count - 1)} className={`${optionLook(count - 1 === active)} border-t`}>
              <Icon name="plus" size={14} className="mr-2 inline-block align-[-2px] text-muted" />새 노트 만들기{" "}
              <span className="text-muted">{newTitle}</span>
            </button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
