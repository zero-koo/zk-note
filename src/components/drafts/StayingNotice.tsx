import type { ReactElement, ReactNode } from "react";

/** Stays until the 사용자 has read it. */
export function StayingNotice({ onDismiss, children }: { onDismiss: () => void; children: ReactNode }): ReactElement {
  return (
    <div role="alert" className="flex shrink-0 flex-col gap-2 border-t border-border-strong bg-sidebar px-4 py-3 text-sm">
      {children}
      <button
        type="button"
        onClick={onDismiss}
        className="self-start rounded border border-border-strong px-3 py-1.5 hover:bg-hover pointer-coarse:min-h-[44px]"
      >
        닫기
      </button>
    </div>
  );
}
