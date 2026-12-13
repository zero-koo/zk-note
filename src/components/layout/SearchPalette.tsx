/**
 * The ⌘K palette's shell (issue #43). Search itself is its own ticket; until
 * then the palette opens, takes focus, says search is coming, and closes.
 */
import { useEffect, useRef, type ReactElement } from "react";
import { Icon } from "./icons";

export function SearchPalette({ onClose }: { onClose: () => void }): ReactElement {
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const returnTo = document.activeElement;
    input.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (returnTo instanceof HTMLElement) returnTo.focus();
    };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="검색"
        onMouseDown={(e) => e.stopPropagation()}
        className="absolute left-1/2 top-[20%] w-[560px] max-w-[calc(100vw-32px)] -translate-x-1/2 overflow-hidden rounded-lg border border-border-strong bg-surface text-[14px] shadow-popover"
      >
        <div className="flex h-[44px] items-center gap-[8px] border-b px-[14px] text-muted">
          <Icon name="search" />
          <input
            ref={input}
            aria-label="검색어"
            placeholder="노트·태스크·명령 검색"
            className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-subtle"
          />
          <kbd className="rounded border border-border-strong px-[6px] text-[11px] text-subtle">
            Esc
          </kbd>
        </div>
        <p className="px-[8px] py-[24px] text-center text-[13px] text-subtle">검색은 준비 중</p>
      </div>
    </div>
  );
}
