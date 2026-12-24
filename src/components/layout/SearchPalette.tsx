/**
 * The ⌘K palette (issue #48): 노트 by title or body and 태스크 by title, in one
 * list grouped 노트 / 태스크. Opened empty it offers the recent 노트. A 태스크
 * opens the 노트 its checkbox is in at its line (`useRevealTask`), or its own
 * page when no 노트 has it: the 태스크 목록 may fold it under its 상위.
 */
import { keystrokes, normalize } from "~/lib/hangul";
import { shortcutLabel } from "~/lib/shortcuts";
import { useNewIds } from "../drafts/new-ids";
import { useEffect, useState, type ReactElement } from "react";
import { useNavigate } from "@tanstack/react-router";
import { api } from "../../../convex/_generated/api";
import type { PaletteNote, PaletteTask } from "../../../convex/search";
import { matchRuns, searchTerms } from "../../../convex/searchTerms";
import { Command, CommandDialog, CommandGroup, CommandInput, CommandItem, CommandList } from "~/components/ui/command";
import { useConnection } from "~/lib/connection";
import { useSearchQuery } from "~/lib/query-cache";
import { Icon } from "./icons";
import { Spinner, WHEN_CONNECTED } from "./loading";
import { revealHash } from "./use-reveal-task";
import { noteName } from "../notes/note-name";
import { isClosed } from "../../../convex/taskStatus";

export function SearchPalette({
  open,
  onOpenChange,
  onListShortcuts,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onListShortcuts: () => void;
}): ReactElement {
  return (
    <CommandDialog title="검색" open={open} onOpenChange={onOpenChange} className="top-[20%] w-[560px] translate-y-0">
      <Palette onDone={() => onOpenChange(false)} onListShortcuts={onListShortcuts} />
    </CommandDialog>
  );
}

type Results = { query: string; notes: PaletteNote[]; tasks: PaletteTask[] };

/** Opens the list of shortcuts: last while nothing is typed, first once it is asked for. It is found here, so offline too. */
const SHORTCUTS_KEY = "shortcuts";
const SHORTCUTS_WORDS = ["단축키 보기", "키보드 단축키", "shortcuts", "keyboard shortcuts"];
const isForShortcuts = (query: string) => {
  const typed = keystrokes(normalize(query));
  // From "단축" on: "단추" is another word.
  return typed.length > 5 && SHORTCUTS_WORDS.some((word) => keystrokes(normalize(word)).startsWith(typed));
};

const noteKey = (n: PaletteNote) => `note:${n._id}`;
const taskKey = (t: PaletteTask) => `task:${t._id}`;

function Palette({ onDone, onListShortcuts }: { onDone: () => void; onListShortcuts: () => void }): ReactElement {
  const { keyOf } = useNewIds();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const live = useSearchQuery(api.search.palette, query);
  // Typing changes the subscription; keep the last answer on screen until
  // the new one lands so the list does not blink empty on every key. The
  // headings and highlights follow the query that answer is for.
  const [results, setResults] = useState<Results | undefined>(live && { query, ...live });
  const [selected, setSelected] = useState("");
  const asksShortcuts = isForShortcuts(query);
  const { isOffline } = useConnection();
  // What is typed is searched on the server: the last answer would pass for one to it.
  const cannotSearch = isOffline && live === undefined && query.trim() !== "";

  useEffect(() => {
    if (live === undefined) return;
    setResults({ query, ...live });
    const first = live.notes[0] ? noteKey(live.notes[0]) : live.tasks[0] && taskKey(live.tasks[0]);
    setSelected(asksShortcuts ? SHORTCUTS_KEY : (first ?? SHORTCUTS_KEY));
  }, [live, query, asksShortcuts]);

  const found = cannotSearch ? undefined : results;
  const shownFor = found?.query ?? query;
  const terms = searchTerms(shownFor);
  const recent = shownFor.trim() === "";

  const openNote = (note: PaletteNote) => {
    onDone();
    void navigate({ to: "/notes/$noteId", params: { noteId: note._id } });
  };
  const openTask = (task: PaletteTask) => {
    onDone();
    void (task.noteId
      ? navigate({ to: "/notes/$noteId", params: { noteId: task.noteId }, hash: revealHash(task._id) })
      : navigate({ to: "/tasks/$taskId", params: { taskId: task._id } }));
  };

  const shortcuts = (
    <CommandGroup heading="명령">
      <CommandItem
        value={SHORTCUTS_KEY}
        onSelect={() => {
          onDone();
          onListShortcuts();
        }}
      >
        <Icon name="keyboard" className="shrink-0 text-muted" />
        단축키 보기
      </CommandItem>
    </CommandGroup>
  );

  return (
    <Command label="검색어" shouldFilter={false} loop value={selected} onValueChange={setSelected}>
      <CommandInput
        placeholder="노트·태스크 검색"
        value={query}
        onValueChange={setQuery}
        trailing={
          <kbd className="rounded-sm border border-border-strong px-[6px] text-[11px] text-subtle">
            {shortcutLabel("close")}
          </kbd>
        }
      />
      <CommandList>
        {asksShortcuts && shortcuts}
        {found === undefined ? (
          <div className="flex h-[69px] items-center justify-center text-[13px] text-subtle">
            {cannotSearch ? "검색은 연결되면 됩니다" : isOffline ? WHEN_CONNECTED : <Spinner />}
          </div>
        ) : (
          found.notes.length + found.tasks.length === 0 &&
          !asksShortcuts && (
            <p className="py-[24px] text-center text-[13px] text-subtle">
              {recent ? "아직 노트가 없습니다" : "찾은 것이 없습니다"}
            </p>
          )
        )}
        {found && found.notes.length > 0 && (
          <CommandGroup heading={recent ? "최근 노트" : "노트"}>
            {found.notes.map((note) => (
              <CommandItem key={keyOf(note._id)} value={noteKey(note)} onSelect={() => openNote(note)}>
                <Icon name="file" className="shrink-0 text-muted" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">
                    <Marked text={noteName(note.title, note.place === note.title)} terms={terms} />
                  </span>
                  {note.excerpt && (
                    <span className="block truncate text-[12px] text-muted">
                      <Marked text={note.excerpt} terms={terms} />
                    </span>
                  )}
                </span>
                {/* A 데일리 노트's is its date, as it is searched for. */}
                {note.place && <Place>{note.place}</Place>}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {found && found.tasks.length > 0 && (
          <CommandGroup heading="태스크">
            {found.tasks.map((task) => (
              <CommandItem key={keyOf(task._id)} value={taskKey(task)} onSelect={() => openTask(task)}>
                <Icon name="checks" className="shrink-0 text-muted" />
                <span className={`min-w-0 flex-1 truncate ${isClosed(task.status) ? "text-muted line-through" : ""}`}>
                  <Marked text={task.title} terms={terms} />
                </span>
                {task.dueDate && <Place>{task.dueDate}</Place>}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {recent && !asksShortcuts && shortcuts}
      </CommandList>
    </Command>
  );
}

function Marked({ text, terms }: { text: string; terms: string[] }): ReactElement {
  return (
    <>
      {matchRuns(text, terms).map((run, i) =>
        run.hit ? (
          <mark key={i} className="rounded-xs bg-accent-subtle text-accent-fg">
            {run.text}
          </mark>
        ) : (
          run.text
        ),
      )}
    </>
  );
}

function Place({ children }: { children: string }): ReactElement {
  return <span className="shrink-0 text-[12px] text-subtle tabular-nums">{children}</span>;
}
