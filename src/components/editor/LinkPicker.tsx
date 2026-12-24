/**
 * The list that opens when `[[` is typed: the 소유자's 노트, matched by
 * title, to link to. The suggestion plugin tells this component what is
 * typed and where; this component owns the list and the keys that move in it.
 */

import { useNewIds } from "../drafts/new-ids";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactElement } from "react";
import { api } from "../../../convex/_generated/api";
import type { LinkCandidate } from "~/lib/editor/wiki-link";
import { useConnection } from "~/lib/connection";
import { useSearchQuery } from "~/lib/query-cache";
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

export function LinkPicker({ bridge }: { bridge: LinkPickerBridge }): ReactElement | null {
  const { keyOf } = useNewIds();
  const session = useSyncExternalStore(bridge.subscribe, bridge.getSnapshot, bridge.getSnapshot);
  const results = useSearchQuery(api.notes.searchTitles, session?.query ?? null);
  const [active, setActive] = useState(0);
  const { isOffline } = useConnection();

  useEffect(() => setActive(0), [session?.query]);

  const latest = useRef({ session, results, active });
  latest.current = { session, results, active };

  useEffect(() => {
    bridge.handleKeys((event) => {
      const { session, results, active } = latest.current;
      if (!session || !results || results.length === 0) return false;
      if (event.key === "ArrowDown") {
        setActive((active + 1) % results.length);
        return true;
      }
      if (event.key === "ArrowUp") {
        setActive((active - 1 + results.length) % results.length);
        return true;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        session.choose(results[active]);
        return true;
      }
      return false;
    });
    return () => bridge.handleKeys(null);
  }, [bridge]);

  const rect = session?.rect();
  if (!session || !rect) return null;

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
          {results === undefined ? (
            isOffline ? (
              <p className="px-3 py-2 text-muted">연결되면 찾습니다</p>
            ) : (
              <Spinner className="h-[36px]" />
            )
          ) : results.length === 0 ? (
            <p className="px-3 py-2 text-muted">일치하는 노트가 없습니다</p>
          ) : (
            results.map((note, i) => (
              <button
                key={keyOf(note._id)}
                type="button"
                role="option"
                aria-selected={i === active}
                className={`block w-full truncate px-3 py-1.5 pointer-coarse:min-h-[44px] text-left ${
                  i === active ? "bg-accent-subtle" : "hover:bg-hover"
                }`}
                // Keep focus in the editor so the command lands at the caret.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => session.choose(note)}
              >
                {note.title || "제목 없음"}
              </button>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
