/**
 * The list that opens when `[[` is typed: the 소유자's 노트, matched by
 * title, to link to. The suggestion plugin tells this component what is
 * typed and where; this component owns the list and the keys that move in it.
 */

import { useEffect, useRef, useState, useSyncExternalStore, type ReactElement } from "react";
import { useQuery } from "convex/react";
import type { SuggestionOptions, SuggestionProps } from "@tiptap/suggestion";
import { api } from "../../../convex/_generated/api";
import type { LinkCandidate } from "~/lib/editor/wiki-link";

interface PickerSession {
  query: string;
  rect: DOMRect | null;
  choose: (note: LinkCandidate) => void;
}

/**
 * Bridges the suggestion plugin's callbacks to React. One per editor.
 */
export function createLinkPicker() {
  let session: PickerSession | null = null;
  let onKey: ((event: KeyboardEvent) => boolean) | null = null;
  const listeners = new Set<() => void>();

  const set = (next: PickerSession | null) => {
    session = next;
    for (const l of listeners) l();
  };
  const fromProps = (props: SuggestionProps<LinkCandidate>): PickerSession => ({
    query: props.query,
    rect: props.clientRect?.() ?? null,
    choose: (note) => props.command(note),
  });

  const render: NonNullable<SuggestionOptions<LinkCandidate>["render"]> = () => ({
    onStart: (props) => set(fromProps(props)),
    onUpdate: (props) => set(fromProps(props)),
    onExit: () => set(null),
    onKeyDown: ({ event }) => onKey?.(event) ?? false,
  });

  return {
    render,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => session,
    handleKeys(handler: ((event: KeyboardEvent) => boolean) | null) {
      onKey = handler;
    },
  };
}

export type LinkPickerBridge = ReturnType<typeof createLinkPicker>;

export function LinkPicker({ bridge }: { bridge: LinkPickerBridge }): ReactElement | null {
  const session = useSyncExternalStore(bridge.subscribe, bridge.getSnapshot, bridge.getSnapshot);
  const results = useQuery(
    api.notes.searchTitles,
    session ? { query: session.query } : "skip",
  );
  const [active, setActive] = useState(0);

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

  if (!session) return null;

  const style = session.rect
    ? { left: session.rect.left, top: session.rect.bottom + 4 }
    : undefined;

  return (
    <div
      role="listbox"
      aria-label="링크할 노트"
      className="fixed z-50 min-w-64 max-w-96 overflow-hidden rounded-md border border-border bg-surface text-sm shadow-lg"
      style={style}
    >
      {results === undefined ? (
        <p className="px-3 py-2 text-muted">찾는 중…</p>
      ) : results.length === 0 ? (
        <p className="px-3 py-2 text-muted">일치하는 노트가 없습니다</p>
      ) : (
        results.map((note, i) => (
          <button
            key={note._id}
            type="button"
            role="option"
            aria-selected={i === active}
            className={`block w-full truncate px-3 py-1.5 text-left ${
              i === active ? "bg-accent-subtle" : "hover:bg-surface-subtle"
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
  );
}
