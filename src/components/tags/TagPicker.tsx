/**
 * The list that opens as a 태그 is typed in a 노트, to finish it from those
 * there are (ADR-0038). It keeps focus in the editor, which hands it the
 * keys. There is none for a 태그 that is new, which is made by going on
 * typing. Nothing is chosen beforehand when what is typed is a 태그 already, or
 * begins none, so Enter still ends the line.
 */

import type { Editor } from "@tiptap/core";
import { exitSuggestion, type SuggestionProps } from "@tiptap/suggestion";
import { type ReactElement, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { type NoteTagsOptions, otherTagsIn, TAG_PICKER_KEY } from "~/lib/editor/note-tags.ts";
import { withAbove } from "../../../convex/tagText.ts";
import { useNewIds } from "../drafts/new-ids.ts";
import { createSuggestionBridge } from "../editor/suggestion-bridge.ts";
import { Popover, PopoverContent } from "../ui/popover.tsx";
import { isBeginningOf, tagSuggestions } from "./tag-rows.ts";
import { useTaggedNotes } from "./use-tags.ts";

interface PickerSession {
  query: string;
  /** Which of `items` Enter takes until another is chosen, or -1 for none. */
  first: number;
  items: string[];
  /** Where the typed text is, wherever its line has moved to. Null while it is not drawn. */
  rect: () => DOMRect | null;
  choose: (tag: string) => void;
  close: () => void;
}

export function createTagPicker() {
  let elsewhere: readonly string[] = [];
  const allTags = (editor: Editor) => [...elsewhere, ...otherTagsIn(editor.state)];
  const { render, ...bridge } = createSuggestionBridge<SuggestionProps<string>, PickerSession>((props) => ({
    query: props.query,
    first:
      props.items.length === 0 ||
      withAbove(allTags(props.editor)).has(props.query) ||
      !isBeginningOf(props.query, props.items[0])
        ? -1
        : 0,
    items: props.items,
    rect: () => props.clientRect?.() ?? null,
    choose: (tag) => props.command(tag),
    close: () => exitSuggestion(props.editor.view, TAG_PICKER_KEY),
  }));
  const picker: NoteTagsOptions["picker"] = {
    render,
    items: (editor: Editor, query) => tagSuggestions(allTags(editor), query),
  };
  return {
    ...bridge,
    picker,
    /** The 태그 of the other 노트, to finish one from. */
    offer: (tags: readonly string[]) => {
      elsewhere = tags;
    },
    isOpen: () => Boolean(bridge.getSnapshot()?.items.length),
  };
}

export type TagPickerBridge = ReturnType<typeof createTagPicker>;

export function TagPicker({ bridge, noteId }: { bridge: TagPickerBridge; noteId: string }): ReactElement | null {
  const session = useSyncExternalStore(bridge.subscribe, bridge.getSnapshot, bridge.getSnapshot);
  const { notes = [] } = useTaggedNotes();
  const [active, setActive] = useState(0);
  const { idOf } = useNewIds();
  const items = session?.items ?? [];
  const { query, first = -1 } = session ?? {};

  useEffect(
    () => bridge.offer(notes.flatMap(({ _id, tags }) => (idOf(_id) === idOf(noteId) ? [] : tags))),
    [bridge, notes, noteId, idOf],
  );
  // Each key typed starts the choice over.
  useEffect(() => setActive(first), [query, first]);

  const latest = useRef({ session, active });
  latest.current = { session, active };

  useEffect(() => {
    bridge.handleKeys((event) => {
      const now = latest.current;
      if (!now.session || now.session.items.length === 0) {
        return false;
      }
      if (event.isComposing || event.keyCode === 229) {
        return false;
      }
      const count = now.session.items.length;
      if (event.key === "ArrowDown") {
        setActive((now.active + 1) % count);
        return true;
      }
      if (event.key === "ArrowUp") {
        setActive(now.active <= 0 ? count - 1 : now.active - 1);
        return true;
      }
      if ((event.key === "Enter" || event.key === "Tab") && now.active >= 0) {
        now.session.choose(now.session.items[now.active]);
        return true;
      }
      return false;
    });
    return () => bridge.handleKeys(null);
  }, [bridge]);

  const rect = session?.rect();
  if (!session || items.length === 0 || !rect) {
    return null;
  }

  return (
    <Popover open={true} onOpenChange={(open) => !open && session.close()}>
      <PopoverContent
        anchor={{ getBoundingClientRect: () => session.rect() ?? rect }}
        align="start"
        initialFocus={false}
        finalFocus={false}
        className="w-auto max-w-96 min-w-48 rounded-md border-border text-sm"
      >
        <div role="listbox" aria-label="태그" className="overflow-y-auto">
          {items.map((tag, i) => (
            <button
              key={tag}
              type="button"
              role="option"
              aria-selected={i === active}
              className={`block w-full truncate px-3 py-1.5 pointer-coarse:min-h-[44px] text-left ${
                i === active ? "bg-accent-subtle" : "hover:bg-hover"
              }`}
              // Keep focus in the editor so the command lands at the caret.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => session.choose(tag)}
            >
              <span className="text-subtle">#</span>
              {tag}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
