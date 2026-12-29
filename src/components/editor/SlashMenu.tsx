/**
 * The slash menu (issue #50) and the 태스크 picker it opens. The menu sits
 * under the typed `/`, or on the empty line it was opened on, and keeps focus in the editor, which hands it the keys
 * (`createSuggestionBridge`); while 한글 is being composed it takes none, so
 * Enter finishes the syllable instead of picking. Picking 태스크 opens a
 * second list with its own input: a new checkbox, titled by what is typed
 * there, or a copy of a 태스크 that exists (ADR-0012).
 */

import { useNavigate } from "@tanstack/react-router";
import type { Editor } from "@tiptap/core";
import { type ReactElement, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "~/components/ui/command.tsx";
import { Popover, PopoverContent } from "~/components/ui/popover.tsx";
import { ShortcutHint } from "~/components/ui/shortcut-hint.tsx";
import { insertEmoji } from "~/lib/editor/emoji-suggestion.ts";
import {
  closeSlashMenu,
  insertCheckbox,
  insertSimpleBlock,
  type SlashBlock,
  type SlashItem,
  type SlashSession,
  slashSections,
} from "~/lib/editor/slash-menu.ts";
import { insertLink } from "~/lib/editor/wiki-link.ts";
import { localDate } from "~/lib/local-date.ts";
import { NEW_NOTE_TITLE } from "~/lib/note-title.ts";
import { useQuery, useSearchQuery } from "~/lib/query-cache.tsx";
import { ariaShortcut } from "~/lib/shortcuts.ts";
import { api } from "../../../convex/_generated/api.js";
import type { Doc } from "../../../convex/_generated/dataModel.js";
import { useDrafts } from "../drafts/drafts-context.ts";
import { useNewIds } from "../drafts/new-ids.ts";
import { EmojiPanel } from "../emoji/EmojiPanel.tsx";
import { Icon, type IconName } from "../layout/icons.tsx";
import { useEnsureDaily } from "../notes/use-open-daily.ts";
import { KIND_LOOK } from "./block-kinds.ts";
import { createSuggestionBridge } from "./suggestion-bridge.ts";

export const createSlashMenu = () =>
  createSuggestionBridge<SlashSession, SlashSession>((props) => ({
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
  heading1: KIND_LOOK.heading1.icon,
  heading2: KIND_LOOK.heading2.icon,
  heading3: KIND_LOOK.heading3.icon,
  bulletList: KIND_LOOK.bulletList.icon,
  orderedList: KIND_LOOK.orderedList.icon,
  blockquote: KIND_LOOK.blockquote.icon,
  divider: "minus",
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

/** Shows the whole of an option in a list that scrolls, with the heading right above it. */
function reveal(option: Element | undefined): void {
  if (option?.matches(":first-child")) {
    option.closest("[cmdk-group]")?.querySelector("[cmdk-group-heading]")?.scrollIntoView({ block: "nearest" });
  }
  option?.scrollIntoView({ block: "nearest" });
}

export function SlashMenu({
  bridge,
  makesTasks = true,
}: {
  bridge: SlashMenuBridge;
  /** False where a checkbox is no 태스크, so that there is none to choose. */
  makesTasks?: boolean;
}): ReactElement {
  const session = useSyncExternalStore(bridge.subscribe, bridge.getSnapshot, bridge.getSnapshot);
  const [active, setActive] = useState(0);
  // What an item opened to choose from, and the editor what is chosen goes into, at the cursor.
  const [opened, setOpened] = useState<{ block: "task" | "emoji"; editor: Editor } | null>(null);
  const ensureDaily = useEnsureDaily();
  const navigate = useNavigate();
  const { outbox } = useDrafts();
  const list = useRef<HTMLDivElement>(null);
  const filePicker = useRef<HTMLInputElement>(null);
  // The editor the file picker's files go into, at the cursor.
  const fileEditor = useRef<Editor | null>(null);

  const items = session?.items ?? [];
  const itemsKey = items.map((item) => item.block).join();
  useEffect(() => setActive(0), [itemsKey]);

  const choose = ({ editor, range }: SlashSession, item: SlashItem) => {
    // Opened with no "/", there is nothing to take out that would close it.
    if (range.from === range.to) {
      closeSlashMenu(editor);
    }
    switch (item.block) {
      case "task":
      case "emoji":
        editor.chain().focus().deleteRange(range).run();
        if (item.block === "task" && !makesTasks) {
          insertCheckbox(editor, { title: "" });
        } else {
          setOpened({ block: item.block, editor });
        }
        return;
      case "dailyLink": {
        const date = localDate(new Date());
        insertLink(editor, range, { _id: ensureDaily(date), title: date });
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
      const now = latest.current;
      if (!now.session || now.session.items.length === 0) {
        return false;
      }
      if (event.isComposing || event.keyCode === 229) {
        return false;
      }
      const count = now.session.items.length;
      // Here and not whenever `active` changes: a row must not move from under the mouse.
      const move = (to: number) => {
        setActive(to);
        reveal(list.current?.querySelectorAll('[role="option"]')[to]);
      };
      switch (event.key) {
        case "ArrowDown":
          move((now.active + 1) % count);
          return true;
        case "ArrowUp":
          move((now.active - 1 + count) % count);
          return true;
        case "Enter":
        case "Tab":
          now.choose(now.session, now.session.items[now.active]);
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
          if (!open && session) {
            closeSlashMenu(session.editor);
          }
        }}
      >
        <PopoverContent
          anchor={session && anchorAt(session.editor, () => latest.current.session?.range.from ?? 0)}
          align="start"
          initialFocus={false}
          finalFocus={false}
          // Keep focus in the editor, so the block lands at the caret and the keys still come here after a scroll bar is pulled.
          onMouseDown={(e) => e.preventDefault()}
          className="w-[248px] p-[6px]"
        >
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
            <CommandList ref={list} label="블록 삽입" className="p-0">
              {session &&
                slashSections(session).map((section) => (
                  <CommandGroup key={section.name} heading={section.name}>
                    {section.items.map((item) => (
                      <CommandItem
                        key={item.block}
                        value={item.block}
                        aria-keyshortcuts={item.shortcut && ariaShortcut(item.shortcut)}
                        onSelect={() => choose(session, item)}
                        className="py-0"
                      >
                        <Icon name={ICON[item.block]} className="text-muted" />
                        <span className="flex-1">{item.name}</span>
                        {item.hint ? <kbd className="font-mono text-[11px] text-subtle">{item.hint}</kbd> : null}
                        {item.shortcut ? <ShortcutHint id={item.shortcut} /> : null}
                      </CommandItem>
                    ))}
                  </CommandGroup>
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
        multiple={true}
        hidden={true}
        aria-label="첨부할 파일"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          const editor = fileEditor.current;
          if (editor && !editor.isDestroyed) {
            editor.chain().focus().uploadFiles(files).run();
          }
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
    ? // One found by its 상세 or a 완료 조건 would stand here with no sign of why.
      found?.tasks.filter((task) => !task.excerpt)
    : recent?.filter((task) => task.status !== "done").slice(0, RECENT_TASKS);
  // Typing changes the subscription; keep the last answer until the next lands.
  const shown = useRef<PickableTask[]>([]);
  if (live) {
    shown.current = live;
  }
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
      open={true}
      onOpenChange={(open) => {
        if (open) {
          return;
        }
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
        <Command label="태스크 넣기" shouldFilter={false} loop={true} value={selected} onValueChange={setSelected}>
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
