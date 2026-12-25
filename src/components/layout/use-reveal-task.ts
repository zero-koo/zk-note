/**
 * Scrolls a 태스크's line into view when the URL's hash names it: the ⌘K
 * palette opens a 태스크 that way, in its 노트 or in the 태스크 목록 (issue
 * #48). Both draw a 태스크's line with `data-task-id`.
 *
 * The line may not exist yet (a 노트 body loads after the route), so this
 * waits for it a while. It only scrolls: the 노트's lines belong to the
 * editor, and changing them from here would reach its saves.
 */

import { useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";

const PREFIX = "task-";
const WAIT_MS = 5000;

export const revealHash = (taskId: string): string => `${PREFIX}${taskId}`;

export function useRevealTask(): void {
  const hash = useRouterState({ select: (s) => s.location.hash });

  useEffect(() => {
    if (!hash.startsWith(PREFIX)) {
      return;
    }
    const selector = `[data-task-id="${CSS.escape(hash.slice(PREFIX.length))}"]`;
    const reveal = () => {
      const line = document.querySelector(selector);
      line?.scrollIntoView({ block: "center" });
      return line !== null;
    };
    if (reveal()) {
      return;
    }
    const observer = new MutationObserver(() => {
      if (reveal()) {
        observer.disconnect();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    const timer = globalThis.setTimeout(() => observer.disconnect(), WAIT_MS);
    return () => {
      observer.disconnect();
      globalThis.clearTimeout(timer);
    };
  }, [hash]);
}
