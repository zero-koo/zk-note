/**
 * Tells of a new version and applies it when the 사용자 says so, never before: installing replaces the running app
 * (ADR-0006, ADR-0031). Where that would lose something not saved anywhere, it asks once more.
 */

import { useEffect, useState, type ReactElement } from "react";
import { FOCUS_RING } from "~/components/layout/ui";
import { usePlatform } from "~/lib/platform";
import type { PendingUpdate } from "~/lib/platform/types";
import { isSafeToReload } from "~/lib/reload";

type Found = { update: PendingUpdate; stage: "found" | "wouldLose" | "installing" };

const PROMPT_BUTTON = `rounded px-3 py-1.5 whitespace-nowrap disabled:cursor-wait disabled:opacity-60 pointer-coarse:min-h-[44px] ${FOCUS_RING}`;

export function UpdatePrompt(): ReactElement | null {
  const platform = usePlatform();
  const [found, setFound] = useState<Found | null>(null);

  useEffect(
    () =>
      platform.watchForUpdate((update) =>
        setFound((current) => (current?.stage === "installing" ? current : { update, stage: "found" })),
      ),
    [platform],
  );

  if (found === null) return null;
  const { update, stage } = found;

  const install = async () => {
    setFound({ update, stage: "installing" });
    try {
      if (stage !== "wouldLose" && !(await isSafeToReload())) return setFound({ update, stage: "wouldLose" });
      // The app is replaced partway through: only a failure comes back here.
      await update.installAndRelaunch();
    } catch (error) {
      console.warn("업데이트 설치 실패:", error);
      setFound({ update, stage: "found" });
    }
  };

  return (
    <div
      role="status"
      data-testid="update-prompt"
      className="fixed inset-x-0 bottom-0 flex items-center gap-3 border-t border-border-strong bg-sidebar pt-3 pr-[max(16px,env(safe-area-inset-right))] pb-[max(12px,env(safe-area-inset-bottom))] pl-[max(16px,env(safe-area-inset-left))] text-sm"
    >
      <span className="flex-1">
        {stage === "wouldLose" ? (
          "아직 저장하지 못했거나 쓰다 만 글이 있습니다. 지금 다시 시작하면 사라집니다."
        ) : (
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
        onClick={() => setFound(null)}
        className={`${PROMPT_BUTTON} border border-border-strong hover:bg-hover`}
      >
        나중에
      </button>
    </div>
  );
}
