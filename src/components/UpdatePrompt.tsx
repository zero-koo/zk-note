import type { ReactElement } from "react";
import { FOCUS_RING } from "~/components/layout/ui.ts";
import { useUpdates } from "./updates.tsx";

const PROMPT_BUTTON = `rounded px-3 py-1.5 whitespace-nowrap disabled:cursor-wait disabled:opacity-60 pointer-coarse:min-h-[44px] ${FOCUS_RING}`;

/** Tells of a new version at the foot of the screen, and of how installing it goes. */
export function UpdatePrompt(): ReactElement | null {
  const { found, isQuiet, install, putOff } = useUpdates();
  if (found === null || (isQuiet && found.stage === "found")) {
    return null;
  }
  const { update, stage } = found;

  return (
    <div
      role="status"
      data-testid="update-prompt"
      className="fixed inset-x-0 bottom-0 flex items-center gap-3 border-t border-border-strong bg-sidebar pt-3 pr-[max(16px,env(safe-area-inset-right))] pb-[max(12px,env(safe-area-inset-bottom))] pl-[max(16px,env(safe-area-inset-left))] text-sm"
    >
      <span className="flex-1">
        {stage === "wouldLose" && "아직 저장하지 못했거나 쓰다 만 글이 있습니다. 지금 다시 시작하면 사라집니다."}
        {stage === "failed" && "새 버전으로 바꾸지 못했습니다. 연결을 확인하고 다시 해 보세요."}
        {stage !== "wouldLose" && stage !== "failed" && (
          <>
            새 버전{update.version !== undefined && <strong> {update.version}</strong>}이 있습니다.
            {stage === "installing" && " 잠시 후 앱이 다시 시작됩니다."}
          </>
        )}
      </span>
      <button
        type="button"
        disabled={stage === "installing"}
        onClick={() => void install()}
        className={`${PROMPT_BUTTON} ${stage === "wouldLose" ? "border border-danger text-danger" : "bg-accent text-on-accent"}`}
      >
        {stage === "wouldLose" ? "버리고 다시 시작" : update.installLabel}
      </button>
      <button
        type="button"
        disabled={stage === "installing"}
        onClick={putOff}
        className={`${PROMPT_BUTTON} border border-border-strong hover:bg-hover`}
      >
        나중에
      </button>
    </div>
  );
}
