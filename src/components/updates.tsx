/**
 * The new version there is, if any, and moving to it when the 사용자 says so, never before: installing replaces the
 * running app (ADR-0006, ADR-0031). `UpdatePrompt` tells of it, and 설정 has it even while the prompt keeps quiet.
 */

import { createContext, type ReactElement, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { usePlatform } from "~/lib/platform/index.tsx";
import type { PendingUpdate } from "~/lib/platform/types.ts";
import { isSafeToReload, withoutInput } from "~/lib/reload.ts";

/** `wouldLose`: something is saved nowhere, and the 사용자 is asked once more. */
type Stage = "found" | "installing" | "wouldLose" | "failed";

export interface Updates {
  found: { update: PendingUpdate; stage: Stage } | null;
  /** The 사용자 put a version off, and is not told of any until tomorrow. */
  isQuiet: boolean;
  install: () => Promise<void>;
  putOff: () => void;
}

/** Versions come several times a day. */
const QUIET_MS = 24 * 60 * 60 * 1000;
const QUIET_UNTIL_KEY = "zk-note:updates-quiet-until";

const UpdatesContext = createContext<Updates | null>(null);

export function UpdatesProvider({ children }: { children: ReactNode }): ReactElement {
  const platform = usePlatform();
  const [found, setFound] = useState<Updates["found"]>(null);
  const [quietUntil, setQuietUntil] = useState(readQuietUntil);
  const isQuiet = quietUntil !== 0;

  useEffect(
    () =>
      platform.watchForUpdate((update) =>
        setFound((current) =>
          current?.stage === "installing" || current?.stage === "wouldLose" ? current : { update, stage: "found" },
        ),
      ),
    [platform],
  );

  useEffect(() => {
    if (quietUntil === 0) {
      return;
    }
    // One timer for the whole day would stand still while the Mac sleeps or the window is hidden.
    const timer = setInterval(() => Date.now() >= quietUntil && setQuietUntil(0), 60_000);
    return () => clearInterval(timer);
  }, [quietUntil]);

  const updates = useMemo<Updates>(
    () => ({
      found,
      isQuiet,
      async install() {
        if (found === null || found.stage === "installing") {
          return;
        }
        const { update, stage } = found;
        setFound({ update, stage: "installing" });
        try {
          if (stage !== "wouldLose") {
            await update.download?.();
          }
          const isRelaunching = await withoutInput(async () => {
            // After the download, for what was written while it came. Told to go ahead, it still saves what it can.
            const isSafe = await isSafeToReload();
            if (!isSafe && stage !== "wouldLose") {
              return false;
            }
            // The app is replaced partway through: only a failure comes back here.
            await update.installAndRelaunch();
            return true;
          });
          if (!isRelaunching) {
            setFound({ update, stage: "wouldLose" });
          }
        } catch (error) {
          console.warn("업데이트 설치 실패:", error);
          setFound({ update, stage: "failed" });
        }
      },
      putOff() {
        if (found !== null) {
          setFound({ update: found.update, stage: "found" });
        }
        const until = Date.now() + QUIET_MS;
        setQuietUntil(until);
        try {
          localStorage.setItem(QUIET_UNTIL_KEY, String(until));
        } catch {
          // Quiet until the app closes, then.
        }
      },
    }),
    [found, isQuiet],
  );
  return <UpdatesContext.Provider value={updates}>{children}</UpdatesContext.Provider>;
}

export function useUpdates(): Updates {
  const updates = useContext(UpdatesContext);
  if (updates === null) {
    throw new Error("useUpdates() was called outside <UpdatesProvider>.");
  }
  return updates;
}

/** 0 when the 사용자 may be told. */
function readQuietUntil(): number {
  try {
    const until = Number(localStorage.getItem(QUIET_UNTIL_KEY));
    // Further off than it can be, the clock was changed since.
    return until > Date.now() && until <= Date.now() + QUIET_MS ? until : 0;
  } catch {
    return 0;
  }
}
