/**
 * The slash menu (issue #50) and the 태스크 picker it opens. The menu sits
 * under the typed `/` and keeps focus in the editor, which hands it the keys
 * (`createSuggestionBridge`); while 한글 is being composed it takes none, so
 * Enter finishes the syllable instead of picking. Picking 태스크 opens a
 * second list with its own input: a new checkbox, titled by what is typed
 * there, or a copy of a 태스크 that exists (ADR-0012).
 */

import { useDrafts } from "../drafts/DraftsProvider";
import { useNewIds } from "../drafts/new-ids";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactElement } from "react";
import type { Editor, Range } from "@tiptap/core";
import { exitSuggestion } from "@tiptap/suggestion";
import type { Transaction } from "@tiptap/pm/state";
import { api } from "../../../convex/_generated/api";
import type { Doc } from "../../../convex/_generated/dataModel";
import { localDate } from "~/lib/local-date";
import { NEW_NOTE_TITLE } from "~/lib/note-title";
import { insertEmoji } from "~/lib/editor/emoji-suggestion";
import { insertLink } from "~/lib/editor/wiki-link";
import { SLASH_MENU_KEY, insertCheckbox, insertSimpleBlock, type SlashBlock, type SlashItem } from "~/lib/editor/slash-menu";
import { Popover, PopoverContent } from "~/components/ui/popover";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "~/components/ui/command";
import { ariaShortcut } from "~/lib/shortcuts";
import { ShortcutHint } from "~/components/ui/shortcut-hint";
import { useQuery, useSearchQuery } from "~/lib/query-cache";
import { EmojiPanel } from "../emoji/EmojiPanel";
import { Icon, type IconName } from "../layout/icons";
import { useOpenDaily } from "../notes/use-open-daily";
import { useNavigate } from "@tanstack/react-router";
import { KIND_LOOK } from "./block-kinds";
import { createSuggestionBridge } from "./suggestion-bridge";

interface SlashSession {
  editor: Editor;
  items: SlashItem[];
  range: Range;
}

export const createSlashMenu = () =>
  createSuggestionBridge<SlashItem, SlashSession>((props) => ({
    editor: props.editor,
    items: props.items,
    range: props.range,
  }));

export type SlashMenuBridge = ReturnType<typeof createSlashMenu>;

const ICON: Record<SlashBlock, IconName> = {
  task: KIND_LOOK.task.icon,
  plainCheckbox: KIND_LOOK.plainCheckbox.icon,
  dailyLink: "calendar",
  noteLink: "link",
  newNote: "file",
  codeBlock: KIND_LOOK.codeBlock.icon,
  table: "table",
  attachment: "image",
  emoji: "smile",
};

/**
 * Where `at()` is in the editor, on screen, for a popover to hang from. Read
 * each time it is asked, so the popover follows the line when it moves.
 */
const anchorAt = (editor: Editor, at: () => number) => ({
  getBoundingClientRect: () => {
    const { left, top, bottom } = editor.view.coordsAtPos(at());
    return new DOMRect(left, top, 0, bottom - top);
  },
});

export function SlashMenu({ bridge }: { bridge: SlashMenuBridge }): ReactElement {
  const session = useSyncExternalStore(bridge.subscribe, bridge.getSnapshot, bridge.getSnapshot);
  const [active, setActive] = useState(0);
  // What an item opened to choose from, and the editor what is chosen goes into, at the cursor.
  const [opened, setOpened] = useState<{ block: "task" | "emoji"; editor: Editor } | null>(null);
  const openDaily = useOpenDaily();
  const navigate = useNavigate();
  const { outbox } = useDrafts();
  const filePicker = useRef<HTMLInputElement>(null);
  // The editor the file picker's files go into, at the cursor.
  const fileEditor = useRef<Editor | null>(null);

  const items = session?.items ?? [];
  const itemsKey = items.map((item) => item.block).join();
  useEffect(() => setActive(0), [itemsKey]);

  const choose = ({ editor, range }: SlashSession, item: SlashItem) => {
    switch (item.block) {
      case "task":
      case "emoji":
        editor.chain().focus().deleteRange(range).run();
        setOpened({ block: item.block, editor });
        return;
      case "dailyLink": {
        editor.chain().focus().deleteRange(range).run();
        const date = localDate(new Date());
        // Today's 데일리 노트 is made first if it has none, which may wait for the
        // backend a moment. Edits made meanwhile move the spot the link goes
        // to along with the text around it.
        let at = editor.state.selection.from;
        const follow = ({ transaction }: { transaction: Transaction }) => {
          at = transaction.mapping.map(at);
        };
        editor.on("transaction", follow);
        void openDaily(date)
          .then((noteId) => {
            if (!editor.isDestroyed) insertLink(editor, { from: at, to: at }, { _id: noteId, title: date });
          })
          .finally(() => editor.off("transaction", follow));
        return;
      }
      case "newNote": {
        const noteId = outbox.makeNote(NEW_NOTE_TITLE, null);
        insertLink(editor, range, { _id: noteId, title: NEW_NOTE_TITLE });
        // Opened by its local id: waiting for the real one would leave what is typed next in this 노트.
        void navigate({ to: "/notes/$noteId", params: { noteId }, state: { isNewNote: true } });
        return;
      }
      case "attachment":
        editor.chain().focus().deleteRange(range).run();
        fileEditor.current = editor;
        filePicker.current?.click();
        return;
      default:
        insertSimpleBlock(editor, range, item.block);
    }
  };

  const latest = useRef({ session, active, choose });
  latest.current = { session, active, choose };

  useEffect(() => {
    bridge.handleKeys((event) => {
      const { session, active, choose } = latest.current;
      if (!session || session.items.length === 0) return false;
      if (event.isComposing || event.keyCode === 229) return false;
      const count = session.items.length;
      switch (event.key) {
        case "ArrowDown":
          setActive((active + 1) % count);
          return true;
        case "ArrowUp":
          setActive((active - 1 + count) % count);
          return true;
        case "Enter":
        case "Tab":
          choose(session, session.items[active]);
          return true;
        default:
          return false;
      }
    });
    return () => bridge.handleKeys(null);
  }, [bridge]);

  return (
    <>
      <Popover
        open={session !== null && items.length > 0}
        onOpenChange={(open) => {
          if (!open && session) exitSuggestion(session.editor.view, SLASH_MENU_KEY);
        }}
      >
        <PopoverContent
          anchor={session && anchorAt(session.editor, () => latest.current.session?.range.from ?? 0)}
          align="start"
          initialFocus={false}
          finalFocus={false}
          className="w-[248px] p-[6px]"
        >
          <p className="px-[8px] pt-[4px] pb-[6px] text-[11px] font-semibold text-subtle">블록 삽입</p>
          <Command
            shouldFilter={false}
            value={items[active]?.block ?? ""}
            onValueChange={(block) =>
              setActive(
                Math.max(
                  0,
                  items.findIndex((item) => item.block === block),
                ),
              )
            }
          >
            <CommandList label="블록 삽입" className="p-0">
              {items.map((item) => (
                <CommandItem
                  key={item.block}
                  value={item.block}
                  aria-keyshortcuts={item.shortcut && ariaShortcut(item.shortcut)}
                  // Keep focus in the editor so the block lands at the caret.
                  onMouseDown={(e) => e.preventDefault()}
                  onSelect={() => session && choose(session, item)}
                  className="py-0"
                >
                  <Icon name={ICON[item.block]} className="text-muted" />
                  <span className="flex-1">{item.name}</span>
                  {item.hint && <kbd className="font-mono text-[11px] text-subtle">{item.hint}</kbd>}
                  {item.shortcut && <ShortcutHint id={item.shortcut} />}
                </CommandItem>
              ))}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {opened?.block === "task" && <TaskPicker editor={opened.editor} onDone={() => setOpened(null)} />}
      {opened?.block === "emoji" && (
        <EmojiPanel
          anchor={anchorAt(opened.editor, () => opened.editor.state.selection.from)}
          onPick={(char) => insertEmoji(opened.editor, opened.editor.state.selection, char)}
          onClose={() => {
            // At once, as in TaskPicker.
            opened.editor.view.focus();
            setOpened(null);
          }}
        />
      )}
      <input
        ref={filePicker}
        type="file"
        multiple
        hidden
        aria-label="첨부할 파일"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          const editor = fileEditor.current;
          if (editor && !editor.isDestroyed) editor.chain().focus().uploadFiles(files).run();
        }}
      />
    </>
  );
}

/** How many 태스크 the picker offers before anything is typed. */
const RECENT_TASKS = 8;

type PickableTask = Pick<Doc<"tasks">, "_id" | "title" | "status">;

const NEW_TASK = "new";
const taskKey = (task: PickableTask) => `task:${task._id}`;

function TaskPicker({ editor, onDone }: { editor: Editor; onDone: () => void }): ReactElement {
  const { keyOf } = useNewIds();
  const [query, setQuery] = useState("");
  const title = query.trim();
  const found = useSearchQuery(api.search.palette, title || null);
  const recent = useQuery(api.tasks.list, title ? "skip" : {});
  const live: PickableTask[] | undefined = title
    ? found?.tasks
    : recent?.filter((task) => task.status !== "done").slice(0, RECENT_TASKS);
  // Typing changes the subscription; keep the last answer until the next lands.
  const shown = useRef<PickableTask[]>([]);
  if (live) shown.current = live;
  const tasks = shown.current;

  // A 태스크 titled exactly as typed is what Enter takes; otherwise a new one.
  const exact = title ? tasks.find((task) => task.title === title) : undefined;
  const [selected, setSelected] = useState(NEW_TASK);
  useEffect(() => setSelected(exact ? taskKey(exact) : NEW_TASK), [title, exact]);

  const put = (task: Parameters<typeof insertCheckbox>[1]) => {
    onDone();
    insertCheckbox(editor, task);
  };

  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (open) return;
        // At once, not a frame later as `commands.focus()` does: keys typed
        // right after Esc would land nowhere.
        editor.view.focus();
        onDone();
      }}
    >
      <PopoverContent
        anchor={anchorAt(editor, () => editor.state.selection.from)}
        align="start"
        finalFocus={false}
        className="w-[320px]"
      >
        <Command label="태스크 넣기" shouldFilter={false} loop value={selected} onValueChange={setSelected}>
          <CommandInput placeholder="태스크 찾기 또는 새로 만들기" value={query} onValueChange={setQuery} />
          <CommandList label="넣을 태스크">
            <CommandItem value={NEW_TASK} onSelect={() => put({ title })}>
              <Icon name="plus" className="text-muted" />
              <span className="min-w-0 flex-1 truncate">
                {title ? (
                  <>
                    새 태스크 <span className="font-semibold">{title}</span>
                  </>
                ) : (
                  "새 태스크"
                )}
              </span>
            </CommandItem>
            {tasks.length > 0 && (
              <CommandGroup heading={title ? "태스크" : "최근 태스크"}>
                {tasks.map((task) => (
                  <CommandItem key={keyOf(task._id)} value={taskKey(task)} onSelect={() => put({ taskId: task._id })}>
                    <Icon name="square" className="text-muted" />
                    <span className={`min-w-0 flex-1 truncate ${task.status === "done" ? "text-subtle line-through" : ""}`}>
                      {task.title}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
