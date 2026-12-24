/**
 * Which screen the shell is framing, read from the path. The shell's parts
 * (breadcrumb, right panel) decide what to show from this one value instead
 * of each matching routes on its own.
 */
import type { Id } from "../../../convex/_generated/dataModel";

export type Screen =
  | { kind: "note"; noteId: Id<"notes"> }
  | { kind: "daily" }
  | { kind: "notes" }
  | { kind: "noteTrash" }
  | { kind: "tasks" }
  | { kind: "trash" }
  | { kind: "task"; taskId: string }
  | { kind: "projects" }
  | { kind: "project"; projectId: string }
  | { kind: "calendar" }
  | { kind: "chats" }
  | { kind: "chat"; chatId: string }
  | { kind: "settings" }
  | { kind: "other" };

export function screenOf(pathname: string): Screen {
  const [first, second] = pathname.split("/").filter(Boolean);
  if (first === "notes" && second === "trash") return { kind: "noteTrash" };
  if (first === "notes" && second !== undefined) {
    return { kind: "note", noteId: decodeURIComponent(second) as Id<"notes"> };
  }
  if (first === "notes") return { kind: "notes" };
  if (first === "daily") return { kind: "daily" };
  if (first === "tasks" && second === "trash") return { kind: "trash" };
  if (first === "tasks" && second !== undefined) return { kind: "task", taskId: decodeURIComponent(second) };
  if (first === "tasks") return { kind: "tasks" };
  if (first === "projects" && second !== undefined) return { kind: "project", projectId: decodeURIComponent(second) };
  if (first === "projects") return { kind: "projects" };
  if (first === "calendar") return { kind: "calendar" };
  if (first === "chat" && second !== undefined) return { kind: "chat", chatId: decodeURIComponent(second) };
  if (first === "chat") return { kind: "chats" };
  if (first === "settings") return { kind: "settings" };
  return { kind: "other" };
}

/** The 휴지통, 태스크, 프로젝트 and 대화 screens are 700px wide on their own; they have no right panel (DESIGN.md 「Layout」). */
const WITHOUT_RIGHT_PANEL: readonly Screen["kind"][] = [
  "noteTrash",
  "tasks",
  "trash",
  "task",
  "projects",
  "project",
  "chats",
  "chat",
];
export const hasRightPanel = (screen: Screen): boolean => !WITHOUT_RIGHT_PANEL.includes(screen.kind);

/** Whether a 노트 is on the screen, or on its way there: `/daily` leads to one. */
export const showsNote = (screen: Screen): boolean => screen.kind === "note" || screen.kind === "daily";

export const SCREEN_SCROLL_ID = "screen";

/**
 * What the router scrolls to the top when a screen opens. The shell keeps one
 * scroller for all of them, so a screen would open as far down as the last one
 * was left. A 대화 scrolls itself, to its latest 말.
 */
export function scrollerToReset(): Element | null {
  if (screenOf(window.location.pathname).kind === "chat") return null;
  return document.querySelector(`[data-scroll-restoration-id="${SCREEN_SCROLL_ID}"]`);
}
