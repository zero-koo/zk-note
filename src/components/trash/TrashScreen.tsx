/**
 * A 휴지통 screen, for 태스크 (ADR-0017) or 노트 (ADR-0029): what was deleted,
 * most recently deleted first, each with the days left before it is purged and
 * a way back.
 */
import type { ReactElement, ReactNode } from "react";
import type { useEditLock } from "~/lib/connection";
import { Loading, RowsShape } from "../layout/loading";
import { FOCUS_RING } from "../layout/ui";
import { daysLeft } from "./days-left";

interface Trashed<Id extends string> {
  id: Id;
  icon: ReactNode;
  title: string;
  /** The title as the row shows it. The text itself when absent. */
  shown?: ReactNode;
  purgeAt: number;
}

export function TrashScreen<Id extends string>({
  what,
  items,
  restore,
  lock,
  failed = false,
}: {
  what: "태스크" | "노트";
  /** Undefined while loading. */
  items: Trashed<Id>[] | undefined;
  restore: (id: Id) => void;
  lock: ReturnType<typeof useEditLock>;
  /** The last 복원 did not get through. */
  failed?: boolean;
}): ReactElement {
  const now = Date.now();

  return (
    <main className="mx-auto max-w-[calc(var(--editor-measure)+96px)] px-[48px] pt-[48px] pb-[120px] mobile:px-[20px] mobile:pt-[24px] mobile:pb-[40px]">
      <header className="mb-[24px]">
        <h1 className="text-[32px] leading-[1.25] font-bold tracking-[-0.025em] mobile:text-[26px]">휴지통</h1>
        <p className="mt-[6px] text-[13px] text-muted">지운 {what}는 30일 동안 여기 있다가 완전히 지워집니다.</p>
      </header>
      {failed && (
        <p role="alert" className="mb-[12px] text-[13px] text-danger">
          복원하지 못했습니다. 다시 해 보세요.
        </p>
      )}
      {items === undefined ? (
        <Loading>
          <RowsShape rowClassName="mobile:h-[67px]" />
        </Loading>
      ) : items.length === 0 ? (
        <p className="text-[14px] text-muted">휴지통이 비어 있습니다.</p>
      ) : (
        <ul aria-label="휴지통" className="overflow-hidden rounded-xl border">
          {items.map(({ id, icon, title, shown, purgeAt }) => {
            const days = daysLeft(purgeAt, now);
            return (
              <li
                key={id}
                className="grid min-h-[40px] pointer-coarse:min-h-[44px] grid-cols-[18px_minmax(0,1fr)_auto_auto] items-center gap-[10px] border-t px-[10px] first:border-t-0 mobile:grid-cols-[18px_minmax(0,1fr)_auto] mobile:gap-y-[2px] mobile:px-[12px] mobile:py-[8px] pointer-coarse:mobile:pt-0"
              >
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
                  onClick={() => restore(id)}
                  {...lock}
                  className={`touch-target h-[28px] rounded-md border border-border-strong px-[10px] text-[13px] hover:bg-hover mobile:col-start-3 mobile:row-start-1 ${FOCUS_RING}`}
                >
                  복원
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
