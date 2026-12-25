/** At the foot of a list of 태스크: what was just done to several, and what can be done to those picked (DESIGN.md 「여러 태스크 고르기」). */

import { useConvex } from "convex/react";
import { type ComponentProps, type ReactElement, type ReactNode, useRef, useState } from "react";
import { type EditLockProps, useConnection, useEditLock, useOutboxLock } from "~/lib/connection.tsx";
import { isLocalId } from "~/lib/drafts/names.ts";
import { useQuery } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Doc } from "../../../convex/_generated/dataModel.js";
import { TOGETHER_LIMIT } from "../../../convex/limits.ts";
import { useDrafts } from "../drafts/drafts-context.ts";
import { useNewIds } from "../drafts/new-ids.ts";
import { Icon, type IconName } from "../layout/icons.tsx";
import { BUTTON, FOCUS_RING, ICON_BUTTON } from "../layout/ui.ts";
import { openProjects, ProjectOptions } from "../projects/ProjectOptions.tsx";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "../ui/command.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "../ui/dropdown-menu.tsx";
import { Popover, PopoverContent } from "../ui/popover.tsx";
import { DayForm } from "./MoveOverdue.tsx";
import { StatusRadioItems } from "./status-menu.tsx";
import { TrashDialog } from "./TrashDialog.tsx";
import { UndoNotice } from "./UndoNotice.tsx";
import type { Picks } from "./use-picks.ts";
import type { Together } from "./use-together.ts";

type Task = Doc<"tasks">;

/** @param tasks  Every 태스크 of the screen, whose 태그 are on offer. */
export function ListFoot({
  picks,
  together,
  tasks,
}: {
  picks: Picks;
  together: Together;
  tasks: readonly Task[];
}): ReactElement {
  return (
    <div className="pointer-events-none sticky bottom-[16px] z-10 flex flex-col items-center gap-[8px]">
      <UndoNotice notice={together.notice} onDismiss={together.dismiss} />
      {picks.isPicking ? <PickedBar picks={picks} together={together} tasks={tasks} /> : null}
    </div>
  );
}

const BAR_BUTTON = `flex h-[30px] items-center gap-[6px] rounded-md px-[8px] text-[13px] whitespace-nowrap not-disabled:hover:bg-hover not-data-locked:disabled:opacity-50 data-locked:opacity-50 pointer-coarse:h-[44px] pointer-coarse:min-w-[44px] pointer-coarse:justify-center ${FOCUS_RING}`;

const Label = ({ icon, children }: { icon: IconName; children: ReactNode }) => (
  <>
    <Icon name={icon} size={14} className="text-muted mobile:hidden" />
    {children}
  </>
);

function PickedBar({ picks, together, tasks }: ComponentProps<typeof ListFoot>): ReactElement {
  const { picked } = picks;
  const outboxLock = useBarLock(together);
  const status = picked.every((task) => task.status === picked[0].status) ? picked[0].status : null;
  return (
    <fieldset
      aria-label="고른 태스크"
      data-keeps-picks=""
      className="pointer-events-auto flex min-w-0 max-w-full items-center gap-[4px] rounded-lg border border-border-strong bg-surface p-[6px] text-[13px] shadow-popover mobile:flex-wrap"
    >
      <span role="status" className="px-[8px] tabular-nums whitespace-nowrap mobile:grow">
        <span className="font-semibold">{picked.length}개 고름</span>
        {picked.length >= TOGETHER_LIMIT && <span className="text-muted"> · 한 번에 {TOGETHER_LIMIT}개까지</span>}
        {together.isSaving ? <span className="text-muted"> · 바꾸는 중</span> : null}
      </span>
      <div className="flex items-center gap-[2px] mobile:order-last mobile:basis-full mobile:justify-between">
        <DropdownMenu>
          <DropdownMenuTrigger {...outboxLock} className={BAR_BUTTON}>
            <Label icon="checks">상태</Label>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start">
            <StatusRadioItems status={status} onChange={(to) => together.setStatus(picked, to)} />
          </DropdownMenuContent>
        </DropdownMenu>
        <DueButton picked={picked} together={together} />
        <ProjectButton picked={picked} together={together} />
        <TagButton picked={picked} together={together} tasks={tasks} />
        <TrashButton picked={picked} together={together} />
      </div>
      <button
        type="button"
        aria-label="고르기 풀기"
        onClick={picks.clear}
        className={`pointer-coarse:size-[44px] ${ICON_BUTTON}`}
      >
        <Icon name="x" size={14} />
      </button>
    </fieldset>
  );
}

interface ButtonProps {
  picked: readonly Task[];
  together: Together;
}

/** A button of the bar and what opens over it. */
function BarPopover({
  icon,
  name,
  className,
  children,
  ...lock
}: {
  icon: IconName;
  name: string;
  className: string;
  /** Given what closes it. */
  children: (close: () => void) => ReactNode;
} & EditLockProps): ReactElement {
  const anchor = useRef<HTMLButtonElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <button
        ref={anchor}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(true)}
        {...lock}
        className={BAR_BUTTON}
      >
        <Label icon={icon}>{name}</Label>
      </button>
      <Popover open={isOpen && !lock.disabled} onOpenChange={setIsOpen}>
        <PopoverContent anchor={anchor} side="top" align="start" aria-label={`고른 태스크의 ${name}`} className={className}>
          {children(() => setIsOpen(false))}
        </PopoverContent>
      </Popover>
    </>
  );
}

function DueButton({ picked, together }: ButtonProps): ReactElement {
  const lock = useBarLock(together);
  const hasDue = picked.some(({ dueDate }) => dueDate !== undefined);
  const repeating = picked.filter(({ repeat }) => repeat !== undefined).length;
  return (
    <BarPopover icon="calendar" name="기한" {...lock} className="w-auto max-w-[calc(100vw-32px)] gap-[8px] p-[12px]">
      {(close) => {
        const set = (to: string | null) => {
          close();
          together.setDueDate(picked, to);
        };
        return (
          <>
            <DayForm label="정할 날" button="정하기" onPick={set} />
            {hasDue ? (
              <button type="button" onClick={() => set(null)} {...lock} className={`self-start ${BUTTON}`}>
                기한 없애기
              </button>
            ) : null}
            {repeating > 0 && <p className="text-[12px] text-subtle">기한을 없애면 {repeating}개의 반복도 끝납니다.</p>}
          </>
        );
      }}
    </BarPopover>
  );
}

/** While the server is yet to answer the last change, another would take its 되돌리기 away. */
function useBarLock({ isSaving }: Together): EditLockProps {
  const lock = useOutboxLock();
  return isSaving ? { ...lock, disabled: true } : lock;
}

/** The lock of what only the server can change. It knows of none it has not made yet, and out of its reach nothing would show. */
function useServerLock({ picked, together }: ButtonProps): EditLockProps {
  const { idOf } = useNewIds();
  const { isOffline } = useConnection();
  const lock = useEditLock(isOffline || picked.some(({ _id }) => isLocalId(idOf(_id))));
  return together.isSaving ? { ...lock, disabled: true } : lock;
}

const LEADING_HASH = /^#/u;

const LIST_POPOVER = "w-[300px] max-w-[calc(100vw-32px)]";

function ProjectButton(props: ButtonProps): ReactElement {
  const { picked, together } = props;
  const lock = useServerLock(props);
  return (
    <BarPopover icon="layers" name="프로젝트" {...lock} className={LIST_POPOVER}>
      {(close) => (
        <ProjectChoice
          picked={picked}
          onChoose={(project) => {
            close();
            together.setProject(picked, project);
          }}
        />
      )}
    </BarPopover>
  );
}

function ProjectChoice({
  picked,
  onChoose,
}: {
  picked: readonly Task[];
  onChoose: (project: Doc<"projects"> | null) => void;
}): ReactElement {
  const projects = useQuery(api.projects.list, {}) ?? [];
  const [sought, setSought] = useState("");
  const [{ projectId }] = picked;
  const isSame = picked.every((task) => task.projectId === projectId);
  return (
    <Command label="프로젝트 고르기" shouldFilter={false} loop={true}>
      <CommandInput placeholder="프로젝트 찾기" value={sought} onValueChange={setSought} />
      <CommandList>
        <CommandEmpty>맞는 프로젝트가 없습니다</CommandEmpty>
        <ProjectOptions
          projects={openProjects(projects, sought.trim())}
          chosen={isSame ? projectId : undefined}
          onChoose={(id) => onChoose(projects.find(({ _id }) => _id === id) ?? null)}
        />
        {sought.trim() === "" && picked.some((task) => task.projectId !== undefined) && (
          <CommandItem value="clear" onSelect={() => onChoose(null)}>
            <Icon name="x" size={14} className="text-subtle" />
            프로젝트에서 빼기
          </CommandItem>
        )}
      </CommandList>
      <p className="border-t px-[14px] py-[8px] text-[12px] text-subtle">옮기면 그 프로젝트의 다음 번호를 받습니다</p>
    </Command>
  );
}

function TagButton({ tasks, ...props }: ButtonProps & { tasks: readonly Task[] }): ReactElement {
  const { picked, together } = props;
  const lock = useServerLock(props);
  return (
    <BarPopover icon="tag" name="태그" {...lock} className={LIST_POPOVER}>
      {(close) => (
        <TagChoice
          picked={picked}
          tasks={tasks}
          onChoose={(tag, isOn) => {
            close();
            together.setTag(picked, tag, isOn);
          }}
        />
      )}
    </BarPopover>
  );
}

/** One all of them have is taken off, and any other put on all. */
function TagChoice({
  picked,
  tasks,
  onChoose,
}: {
  picked: readonly Task[];
  tasks: readonly Task[];
  onChoose: (tag: string, isOn: boolean) => void;
}): ReactElement {
  const [typed, setTyped] = useState("");
  const sought = typed.trim().replace(LEADING_HASH, "").trim();
  const countOf = (tag: string) => picked.filter(({ tags }) => tags.includes(tag)).length;
  const all = [...new Set(tasks.flatMap(({ tags }) => tags))].sort((a, b) => a.localeCompare(b));
  const shown = all.filter((tag) => tag.toLowerCase().includes(sought.toLowerCase()));
  return (
    <Command label="태그 고르기" shouldFilter={false} loop={true}>
      <CommandInput placeholder="태그 찾기 또는 새로 적기" value={typed} onValueChange={setTyped} />
      <CommandList>
        {shown.map((tag) => {
          const count = countOf(tag);
          const isOnAll = count === picked.length;
          return (
            <CommandItem key={tag} value={tag} onSelect={() => onChoose(tag, !isOnAll)}>
              <span className="min-w-0 flex-1 truncate">
                <span className="text-subtle">#</span>
                {tag}
              </span>
              {isOnAll ? (
                <span className="text-[12px] text-muted">모두에서 떼기</span>
              ) : (
                count > 0 && <span className="text-[12px] text-subtle">{count}개에 있음</span>
              )}
            </CommandItem>
          );
        })}
        {sought !== "" && !all.includes(sought) && (
          <CommandItem value={`new ${sought}`} onSelect={() => onChoose(sought, true)}>
            <Icon name="plus" size={14} className="text-subtle" />
            <span className="min-w-0 flex-1 truncate">새 태그 “{sought}” 달기</span>
          </CommandItem>
        )}
        {sought === "" && all.length === 0 && (
          <p className="px-[8px] py-[6px] text-[13px] text-subtle">아직 태그가 없습니다. 적으면 새로 답니다.</p>
        )}
      </CommandList>
    </Command>
  );
}

/** Asks once where a 노트 shows any of them, as a row's own menu does of one. */
function TrashButton({ picked, together }: ButtonProps): ReactElement {
  const convex = useConvex();
  const { outbox } = useDrafts();
  const { isReachable } = useConnection();
  const lock = useBarLock(together);
  /** How many of those to go 노트 show, null when that is not known. */
  const [asking, setAsking] = useState<{ tasks: readonly Task[]; shown: number | null } | null>(null);
  const ask = async () => {
    const ids = picked.map(({ _id }) => outbox.idOf(_id));
    // Read before the server is asked: it may take them in meanwhile.
    const inUnsaved = ids.filter((id) => outbox.notesShowing(id).length > 0);
    const taskIds = ids.filter((id) => !isLocalId(id));
    const inSaved = isReachable ? await convex.query(api.tasksTogether.inNotes, { taskIds }).catch(() => null) : null;
    const shown = [...inUnsaved, ...(inSaved ?? []).filter((id) => !inUnsaved.includes(id))];
    // The server says nothing of one it has not made.
    const isUnsure = picked.some(({ linkedNoteId }, i) => linkedNoteId && (inSaved === null || isLocalId(ids[i])));
    if (shown.length > 0 || isUnsure) {
      setAsking({ tasks: picked, shown: isUnsure ? null : shown.length });
    } else {
      together.trash(picked);
    }
  };
  return (
    <>
      <button type="button" onClick={() => void ask()} {...lock} className={`text-danger ${BAR_BUTTON}`}>
        <Icon name="trash" size={14} className="mobile:hidden" />
        휴지통
      </button>
      <TrashDialog
        open={asking !== null}
        title={`고른 태스크 ${asking?.tasks.length}개를 휴지통으로 옮길까요?`}
        where={asking?.shown ? `그중 ${asking.shown}개가 노트에 있습니다.` : "노트에 있는 태스크가 있습니다."}
        onClose={() => setAsking(null)}
        onTrash={() => together.trash(asking?.tasks ?? [])}
      />
    </>
  );
}
