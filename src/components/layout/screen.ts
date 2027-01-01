/**
 * Which screen the shell is framing, read from the path. The shell's parts
 * (breadcrumb, right panel) decide what to show from this one value instead
 * of each matching routes on its own.
 */
import type { Id } from "../../../convex/_generated/dataModel.js";

export type Screen =
  | { kind: "note"; noteId: Id<"notes"> }
  | { kind: "daily" }
  | { kind: "notes" }
  | { kind: "noteTrash" }
  | { kind: "noteGraph" }
  | { kind: "tag" }
  | { kind: "tasks" }
  | { kind: "trash" }
  | { kind: "task"; taskId: string }
  | { kind: "projects" }
  | { kind: "project"; projectId: string }
  | { kind: "calendar" }
  | { kind: "habits" }
  | { kind: "habit"; habitId: string }
  | { kind: "chat" }
  | { kind: "settings" }
  | { kind: "templates" }
  | { kind: "template"; templateId: string }
  | { kind: "write" }
  | { kind: "other" };

export function screenOf(pathname: string): Screen {
  const [first, second] = pathname.split("/").filter(Boolean);
  if (first === "notes" && second === "trash") {
    return { kind: "noteTrash" };
  }
  if (first === "notes" && second === "graph") {
    return { kind: "noteGraph" };
  }
  if (first === "notes" && second !== undefined) {
    return { kind: "note", noteId: decodeURIComponent(second) as Id<"notes"> };
  }
  if (first === "notes") {
    return { kind: "notes" };
  }
  if (first === "tags") {
    return { kind: "tag" };
  }
  if (first === "daily") {
    return { kind: "daily" };
  }
  if (first === "tasks" && second === "trash") {
    return { kind: "trash" };
  }
  if (first === "tasks" && second !== undefined) {
    return { kind: "task", taskId: decodeURIComponent(second) };
  }
  if (first === "tasks") {
    return { kind: "tasks" };
  }
  if (first === "projects" && second !== undefined) {
    return { kind: "project", projectId: decodeURIComponent(second) };
  }
  if (first === "projects") {
    return { kind: "projects" };
  }
  if (first === "calendar") {
    return { kind: "calendar" };
  }
  if (first === "habits" && second !== undefined) {
    return { kind: "habit", habitId: decodeURIComponent(second) };
  }
  if (first === "habits") {
    return { kind: "habits" };
  }
  if (first === "chat") {
    return { kind: "chat" };
  }
  if (first === "settings") {
    return { kind: "settings" };
  }
  if (first === "templates" && second !== undefined) {
    return { kind: "template", templateId: decodeURIComponent(second) };
  }
  if (first === "templates") {
    return { kind: "templates" };
  }
  if (first === "write") {
    return { kind: "write" };
  }
  return { kind: "other" };
}

/** Whether a 노트 is on the screen, or on its way there: `/daily` leads to one. */
export const showsNote = (screen: Screen): boolean => screen.kind === "note" || screen.kind === "daily";

/** Whether the screen has a right panel (DESIGN.md 「Layout」). */
export const hasRightPanel = (screen: Screen): boolean => showsNote(screen) || screen.kind === "calendar";

export const SCREEN_SCROLL_ID = "screen";

/**
 * The one scroller all screens share. The router scrolls it to the top when a
 * screen opens, or that would open as far down as the last one was left.
 */
export const SCREEN_SCROLLER = `[data-scroll-restoration-id="${SCREEN_SCROLL_ID}"]`;
