/**
 * The list that opens when `[[` is typed: the 소유자's 노트, matched by
 * title, to link to, and last a new one by the name typed. The suggestion
 * plugin tells this component what is typed and where; this component owns the
 * list and the keys that move in it.
 */

import { exitSuggestion, type SuggestionProps } from "@tiptap/suggestion";
import { type MouseEvent, type ReactElement, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useConnection } from "~/lib/connection.tsx";
import { isTaskTitle } from "~/lib/editor/slash-menu.ts";
import type { LinkCandidate } from "~/lib/editor/wiki-link.ts";
import { useQuery, useSearchQuery, useUncachedQuery } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Id } from "../../../convex/_generated/dataModel.js";
import { LINK_PICKER_LIMIT } from "../../../convex/limits.ts";
import { useDrafts } from "../drafts/drafts-context.ts";
import { useNewIds } from "../drafts/new-ids.ts";
import { Icon } from "../layout/icons.tsx";
import { Spinner } from "../layout/loading.tsx";
import { Popover, PopoverContent } from "../ui/popover.tsx";
import { useBackCloses, useShortcutCloses } from "../ui/use-back-closes.ts";
import { createSuggestionBridge } from "./suggestion-bridge.ts";

interface PickerSession {
  query: string;
  /** Where the typed text is, wherever its line has moved to. Null while it is not drawn. */
  rect: () => DOMRect | null;
  choose: (note: LinkCandidate) => void;
  /** Puts the list away and leaves what is typed. */
  close: () => void;
  /** A 태스크's title keeps only the link's text (ADR-0012), which would leave a new 노트 with nothing pointing at it. */
  canMakeNote: boolean;
}

export const createLinkPicker = () =>
  createSuggestionBridge<SuggestionProps<LinkCandidate>, PickerSession>((props) => ({
    query: props.query,
    rect: () => props.clientRect?.() ?? null,
    choose: (note) => props.command(note),
    close: () => exitSuggestion(props.editor.view),
    canMakeNote: !isTaskTitle(props.editor.state.doc.resolve(props.range.from)),
  }));

export type LinkPickerBridge = ReturnType<typeof createLinkPicker>;

/**
 * The 노트 whose title matches, those titled just as typed first. The server
 * answers its few best matches, which may leave out one titled just so, and
 * knows nothing of what was made or renamed here and is not sent yet. So it is
 * asked for the exact title too, and the lists this device keeps are looked in.
 * Out of the server's reach those lists are all there is.
 */
function useCandidates(query: string | null): LinkCandidate[] | undefined {
  const { isOffline } = useConnection();
  const title = query?.trim() ?? "";
  const found = useSearchQuery(api.notes.searchTitles, query);
  // biome-ignore lint/plugin/no-uncached-query: Asked anew with every key, as the search is.
  const named = useUncachedQuery(api.notes.resolveTitles, title ? { titles: [title] } : "skip");
  const args = query === null ? "skip" : {};
  const tree = useQuery(api.tree.get, args);
  const days = useQuery(api.dailyNotes.list, args);
  const answered = found && (title === "" || named) ? [...(named ?? []).flatMap(noteNamed), ...found] : undefined;
  if (!(answered || (isOffline && tree))) {
    return undefined;
  }

  const kept: LinkCandidate[] = [...(tree?.notes ?? []), ...(days ?? []).map(({ _id, date }) => ({ _id, title: date }))];
  const current = new Map(kept.map((note) => [note._id, note]));
  const matching = answered
    ? answered.map((note) => current.get(note._id) ?? note)
    : kept.filter((note) => note.title.toLowerCase().includes(title.toLowerCase()));
  const exact = title === "" ? [] : [...kept, ...matching].filter((note) => note.title === title);
  return [...new Map([...exact, ...matching].map((note) => [note._id, note])).values()].slice(0, LINK_PICKER_LIMIT);
}

const noteNamed = ({ title, noteId }: { title: string; noteId: Id<"notes"> | null }): LinkCandidate[] =>
  noteId ? [{ _id: noteId, title }] : [];

/** A 노트 there is, or one to make by the name typed. */
type Choice = { kind: "note"; note: LinkCandidate } | { kind: "new"; title: string };

const optionLook = (isActive: boolean) =>
  `block w-full truncate px-3 py-1.5 pointer-coarse:min-h-[44px] text-left ${isActive ? "bg-accent-subtle" : "hover:bg-hover"}`;

export function LinkPicker({ bridge }: { bridge: LinkPickerBridge }): ReactElement | null {
  const { keyOf } = useNewIds();
  const { outbox } = useDrafts();
  const session = useSyncExternalStore(bridge.subscribe, bridge.getSnapshot, bridge.getSnapshot);
  const results = useCandidates(session?.query ?? null);
  /** The `keyOfChoice` the arrows went to. The first is chosen until they do. */
  const [wanted, setWanted] = useState<string | null>(null);
  const { isOffline } = useConnection();
  // A new 노트 is offered once it is known what there is already.
  const isLooking = results === undefined && !isOffline;
  const newTitle = isLooking || !session?.canMakeNote ? "" : session.query.trim();
  const choices: Choice[] = (results ?? []).map((note) => ({ kind: "note", note }));
  if (newTitle) {
    choices.push({ kind: "new", title: newTitle });
  }

  const keyOfChoice = (choice: Choice) => (choice.kind === "note" ? keyOf(choice.note._id) : "new");
  // By what it is, not by its place: the list may change under the same query.
  const active = Math.max(
    0,
    choices.findIndex((choice) => keyOfChoice(choice) === wanted),
  );
  useEffect(() => setWanted(null), [session?.query]);

  const choose = (choice: Choice | undefined) => {
    if (choice?.kind === "note") {
      session?.choose(choice.note);
    }
    if (choice?.kind === "new") {
      session?.choose({ _id: outbox.makeNote(choice.title, null), title: choice.title });
    }
  };

  const moveTo = (index: number) => setWanted(keyOfChoice(choices[index]));

  const latest = useRef({ isLooking, choices, active, choose, moveTo });
  latest.current = { isLooking, choices, active, choose, moveTo };

  useEffect(() => {
    bridge.handleKeys((event) => {
      const now = latest.current;
      const count = now.choices.length;
      const isChoosing = event.key === "Enter" || event.key === "Tab";
      // Pressed before the list has come, it would break the line off in the middle of the name.
      if (now.isLooking) {
        return isChoosing;
      }
      if (count === 0) {
        return false;
      }
      if (event.key === "ArrowDown") {
        now.moveTo((now.active + 1) % count);
        return true;
      }
      if (event.key === "ArrowUp") {
        now.moveTo((now.active - 1 + count) % count);
        return true;
      }
      if (isChoosing) {
        now.choose(now.choices[now.active]);
      }
      return isChoosing;
    });
    return () => bridge.handleKeys(null);
  }, [bridge]);

  const rect = session?.rect();
  const isShown = Boolean(session && rect);
  const close = () => session?.close();
  // Not by the Popover's `onOpenChange`: that also comes of a touch on the 노트, which may only scroll it.
  useBackCloses(isShown, close);
  useShortcutCloses(isShown, close);
  if (!(session && rect)) {
    return null;
  }

  const option = (choice: Choice, index: number) => ({
    type: "button" as const,
    role: "option",
    "aria-selected": index === active,
    // Keep focus in the editor so the command lands at the caret.
    onMouseDown: (e: MouseEvent) => e.preventDefault(),
    onClick: () => choose(choice),
  });

  let instead: ReactElement | null = null;
  if (isLooking) {
    instead = <Spinner className="h-[36px]" />;
  } else if (results === undefined) {
    instead = <p className="px-3 py-2 text-muted">연결되면 찾습니다</p>;
  } else if (results.length === 0) {
    instead = <p className="px-3 py-2 text-muted">일치하는 노트가 없습니다</p>;
  }

  return (
    <Popover open={true}>
      <PopoverContent
        anchor={{ getBoundingClientRect: () => session.rect() ?? rect }}
        align="start"
        initialFocus={false}
        finalFocus={false}
        className="w-auto max-w-96 min-w-64 rounded-md border-border text-sm"
      >
        <div role="listbox" aria-label="링크할 노트" className="overflow-y-auto">
          {instead}
          {choices.map((choice, i) =>
            choice.kind === "note" ? (
              <button key={keyOf(choice.note._id)} {...option(choice, i)} className={optionLook(i === active)}>
                {choice.note.title || "제목 없음"}
              </button>
            ) : (
              <button key="new" {...option(choice, i)} className={`${optionLook(i === active)} border-t`}>
                <Icon name="plus" size={14} className="mr-2 inline-block align-[-2px] text-muted" />새 노트 만들기{" "}
                <span className="text-muted">{choice.title}</span>
              </button>
            ),
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
