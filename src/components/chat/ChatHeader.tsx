import type { ReactElement, ReactNode } from "react";
import { Icon } from "../layout/icons.tsx";
import { ICON_BUTTON } from "../layout/ui.ts";
import { useChatPanel } from "./chat-panel.tsx";

/** The line over the list or a 대화. */
export function ChatHeader({ children }: { children: ReactNode }): ReactElement {
  const { close } = useChatPanel();
  return (
    <div className="flex h-[44px] shrink-0 items-center gap-[4px] border-b pr-[10px] pl-[16px] text-[13px] pointer-coarse:gap-[16px] pointer-coarse:pr-[16px]">
      {children}
      <button type="button" aria-label="대화 닫기" title="대화 닫기" onClick={close} className={ICON_BUTTON}>
        <Icon name="x" size={14} />
      </button>
    </div>
  );
}
