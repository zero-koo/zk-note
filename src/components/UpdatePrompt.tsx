/**
 * Tells of a new version and applies it when the 사용자 says so, never before: installing replaces the running app
 * (ADR-0006, ADR-0031). Where that would lose something not saved anywhere, it asks once more.
 */

import { useEffect, useRef, useState, type ReactElement } from "react";
import { usePlatform } from "~/lib/platform";
import type { PendingUpdate } from "~/lib/platform/types";
import { isSafeToReload } from "~/lib/reload";

type Stage = "found" | "wouldLose" | "installing";

const BUTTON = "rounded px-3 py-1.5 whitespace-nowrap disabled:cursor-wait disabled:opacity-60 pointer-coarse:min-h-[44px]";

export function UpdatePrompt(): ReactElement | null {
  const platform = usePlatform();
  const [update, setUpdate] = useState<PendingUpdate | null>(null);
  const [stage, setStage] = useState<Stage>("found");
  const isInstalling = useRef(false);

  useEffect(
    () =>
      platform.watchForUpdate((found) => {
        if (isInstalling.current) return;
        setUpdate(found);
        setStage("found");
      }),
    [platform],
  );

  if (update === null) return null;

  const install = async (mayLose: boolean) => {
    isInstalling.current = true;
    setStage("installing");
    try {
      if (!mayLose && !(await isSafeToReload())) return setStage("wouldLose");
      // The app is replaced partway through: only a failure comes back here.
      await update.installAndRelaunch();
    } catch (error) {
      console.warn("업데이트 설치 실패:", error);
      setStage("found");
    } finally {
      isInstalling.current = false;
    }
  };

  const installLabel = platform.kind === "web" ? "다시 불러오기" : "지금 설치";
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
        onClick={() => void install(stage === "wouldLose")}
        className={`${BUTTON} ${stage === "wouldLose" ? "border border-danger text-danger" : "bg-accent text-on-accent"}`}
      >
        {stage === "wouldLose" ? "버리고 다시 시작" : installLabel}
      </button>
      <button
        type="button"
        disabled={stage === "installing"}
        onClick={() => setUpdate(null)}
        className={`${BUTTON} border border-border-strong hover:bg-hover`}
      >
        나중에
      </button>
    </div>
  );
}
