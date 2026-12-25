/**
 * Bridges a suggestion plugin's callbacks to React: the plugin says what is
 * typed and where, a component reads that as a snapshot and answers the keys
 * the editor sees while the list is open. One per list per editor.
 */

import type { SuggestionOptions, SuggestionProps } from "@tiptap/suggestion";

export function createSuggestionBridge<Item, Session, Chosen = Item>(
  fromProps: (props: SuggestionProps<Item, Chosen>) => Session,
) {
  let session: Session | null = null;
  let onKey: ((event: KeyboardEvent) => boolean) | null = null;
  const listeners = new Set<() => void>();

  const set = (next: Session | null) => {
    session = next;
    for (const l of listeners) {
      l();
    }
  };

  const render: NonNullable<SuggestionOptions<Item, Chosen>["render"]> = () => ({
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
