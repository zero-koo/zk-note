/**
 * A 휴지통 screen, for 태스크 (ADR-0017) or 노트 (ADR-0029): what was deleted,
 * most recently deleted first, each with the days left before it is purged and
 * a way back.
 */

import { type ReactElement, type ReactNode, useRef } from "react";
import { type EditLockProps, useOutboxLock } from "~/lib/connection.tsx";
import type { Seen } from "../../../convex/trash.ts";
import { useNewIds } from "../drafts/new-ids.ts";
import { Icon } from "../layout/icons.tsx";
import { Loading, RowsShape } from "../layout/loading.tsx";
import { BUTTON, FOCUS_RING, ICON_BUTTON } from "../layout/ui.ts";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui/dropdown-menu.tsx";
import { daysLeft } from "./days-left.ts";
import { PurgeDialog } from "./PurgeDialog.tsx";
import { type Purge, type TrashOf, usePurge } from "./use-purge.ts";

interface Trashed<Id extends Seen["id"]> {
  id: Id;
  icon: ReactNode;
  title: string;
  /** The title as the row shows it. The text itself when absent. */
  shown?: ReactNode;
  deletedAt: number;
  purgeAt: number;
}

export function TrashScreen<Id extends Seen["id"]>({
  of,
  items,
  restore,
  isOld,
}: {
  of: TrashOf;
  /** Undefined while loading. */
  items: Trashed<Id>[] | undefined;
  restore: (id: Id) => void;
  /** The list is what the device kept. */
  isOld: boolean;
}): ReactElement {
  const { keyOf } = useNewIds();
  const lock = useOutboxLock(isOld);
  const purge = usePurge(of, items, isOld);
  const heading = useRef<HTMLHeadingElement>(null);
  /** What the question was opened from. It may be gone by the time that closes. */
  const opener = useRef<HTMLElement>(null);
  const hasItems = items !== undefined && items.length > 0;

  return (
    <main className="mx-auto max-w-[calc(var(--editor-measure)+96px)] px-[48px] pt-[48px] pb-[120px] mobile:px-[20px] mobile:pt-[24px] mobile:pb-[40px]">
      <header className="mb-[24px]">
        <div className="flex min-h-[40px] items-center justify-between gap-[12px] pointer-coarse:min-h-[44px]">
          <h1
            ref={heading}
            tabIndex={-1}
            className="text-[32px] leading-[1.25] font-bold tracking-[-0.025em] outline-none mobile:text-[26px]"
          >
            휴지통
          </h1>
          {hasItems ? (
            <button
              type="button"
              disabled={purge.progress.at === "sending" || purge.progress.at === "going"}
              onClick={(e) => {
                opener.current = e.currentTarget;
                purge.askAll();
              }}
              {...purge.lock}
              className={BUTTON}
            >
              휴지통 비우기
            </button>
          ) : null}
        </div>
        <p className="mt-[6px] text-[13px] text-muted">
          지운 {of === "notes" ? "노트" : "태스크"}는 30일 동안 여기 있다가 완전히 지워집니다.
          {hasItems && purge.lock["data-locked"] === "offline"
            ? " 바로 완전히 지우는 것은 서버와 연결되면 할 수 있습니다."
            : null}
        </p>
        <p role="status" className="mt-[6px] text-[13px] text-muted empty:hidden">
          {purge.asked === null ? progressText(purge.progress) : null}
        </p>
      </header>
      {items === undefined && (
        <Loading>
          <RowsShape rowClassName="mobile:h-[67px]" />
        </Loading>
      )}
      {items?.length === 0 && <p className="text-[14px] text-muted">휴지통이 비어 있습니다.</p>}
      {hasItems ? (
        <ul aria-label="휴지통" className="overflow-hidden rounded-xl border">
          {items.map((item) => (
            <TrashRow
              key={keyOf(item.id)}
              item={item}
              restore={() => restore(item.id)}
              lock={lock}
              purge={purge}
              onAsk={(trigger) => {
                opener.current = trigger;
                purge.askOne(item);
              }}
            />
          ))}
        </ul>
      ) : null}
      <PurgeDialog
        of={of}
        purge={purge}
        finalFocus={() => (opener.current?.isConnected ? opener.current : heading.current)}
      />
    </main>
  );
}

function TrashRow<Id extends Seen["id"]>({
  item: { id, icon, title, shown, purgeAt },
  restore,
  lock,
  purge,
  onAsk,
}: {
  item: Trashed<Id>;
  restore: () => void;
  lock: EditLockProps;
  purge: Purge;
  onAsk: (trigger: HTMLElement | null) => void;
}): ReactElement {
  const trigger = useRef<HTMLButtonElement>(null);
  const days = daysLeft(purgeAt, Date.now());
  return (
    <li className="grid min-h-[40px] pointer-coarse:min-h-[44px] grid-cols-[18px_minmax(0,1fr)_auto_auto_auto] items-center gap-[10px] border-t px-[10px] first:border-t-0 mobile:grid-cols-[18px_minmax(0,1fr)_auto_auto] mobile:gap-y-[2px] mobile:px-[12px] mobile:py-[8px] pointer-coarse:mobile:pt-0">
      {icon}
      <span className="min-w-0 truncate text-[14px] text-muted pointer-coarse:py-[11px] mobile:whitespace-normal">
        {shown ?? title}
      </span>
      <span className="text-[12px] text-subtle tabular-nums mobile:col-start-2 mobile:row-start-2">
        {days === 0 ? "곧 완전 삭제" : `${days}일 뒤 완전 삭제`}
      </span>
      <button
        type="button"
        aria-label={`${title} 복원`}
        onClick={restore}
        {...lock}
        className={`touch-target h-[28px] rounded-md border border-border-strong px-[10px] text-[13px] hover:bg-hover mobile:col-start-3 mobile:row-start-1 ${FOCUS_RING}`}
      >
        복원
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger
          ref={trigger}
          aria-label={`${title} 메뉴`}
          className={`${ICON_BUTTON} pointer-coarse:ml-[8px] mobile:col-start-4 mobile:row-start-1`}
        >
          <Icon name="more" size={14} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            disabled={!purge.isSent(id)}
            onClick={() => onAsk(trigger.current)}
            {...purge.lock}
            className="text-danger"
          >
            <Icon name="trash" size={14} />
            완전히 지우기
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

function progressText(progress: Purge["progress"]): string | null {
  switch (progress.at) {
    case "rest":
      return null;
    case "sending":
      return "지우는 중입니다.";
    case "going":
      return "지우는 중입니다. 이 화면을 떠나도 끝까지 지웁니다.";
    case "stalled":
      return "아직 다 지우지 못했습니다. 남은 것이 있으면 다시 비우세요.";
    case "failed":
      return "지우지 못했습니다. 다시 해 보세요.";
    case "done": {
      const { purged, kept } = progress;
      if (purged === 0) {
        return "그사이 복원했거나 이미 지워져, 지운 것이 없습니다.";
      }
      const gone = purged === null ? "완전히 지웠습니다." : `${purged}개를 완전히 지웠습니다.`;
      return kept > 0 ? `${gone} ${kept}개는 그사이 바뀌어 지우지 않았습니다.` : gone;
    }
  }
}
