/**
 * The open 노트's outline, read from the editor on the page: its headings,
 * outside any 태스크's line (a heading in a 태스크's detail is the
 * 태스크's, not the 노트's). Reading the page rather than the saved body
 * keeps the list, the scroll target and the current heading one source, and
 * follows typing before the save lands. It needs nothing from `NoteEditor`;
 * `useRevealTask` finds a 태스크's line the same way.
 */
import { useEffect, useState } from "react";

export interface Heading {
  /** 1 for an h1, and so on. */
  level: number;
  text: string;
}

export interface Outline {
  headings: Heading[];
  /** Index into `headings` of the one being read. */
  current: number | null;
}

/** How far below the top of the page a heading may sit and still be the one being read. */
const READING_LINE_PX = 96;

function headingElements(): HTMLElement[] {
  const body = document.querySelector(".note-body:not(.task-detail-body)");
  if (body === null) return [];
  return [...body.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6")].filter(
    (h) => h.closest("li[data-task-id]") === null,
  );
}

export function scrollToHeading(index: number): void {
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  headingElements()[index]?.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
}

function read(): Outline {
  const elements = headingElements();
  let current: number | null = elements.length > 0 ? 0 : null;
  elements.forEach((h, i) => {
    if (h.getBoundingClientRect().top <= READING_LINE_PX) current = i;
  });
  return {
    headings: elements.map((h) => ({
      level: Number(h.tagName.slice(1)),
      text: h.textContent?.trim() ?? "",
    })),
    current,
  };
}

const same = (a: Outline, b: Outline) => JSON.stringify(a) === JSON.stringify(b);

/** Re-read on every change to the page and every scroll, at most once a frame. */
export function useEditorOutline(): Outline {
  const [outline, setOutline] = useState<Outline>(read);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const next = read();
      setOutline((prev) => (same(prev, next) ? prev : next));
    };
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(update);
    };
    update();
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    // Capturing, so the editor's own scroll container is heard without naming it.
    document.addEventListener("scroll", schedule, { capture: true, passive: true });
    return () => {
      observer.disconnect();
      document.removeEventListener("scroll", schedule, { capture: true });
      cancelAnimationFrame(frame);
    };
  }, []);

  return outline;
}
