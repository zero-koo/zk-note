/**
 * The open 노트 editor's h2 and h3 as the outline counts them
 * (`docOutline`): in the 노트 body, outside any 태스크's line. A stored
 * body holds only a checkbox's id (ADR-0014), so headings in a 태스크's
 * detail are the 태스크's, not the 노트's.
 *
 * Read from the page rather than the editor, so the panel needs nothing from
 * `NoteEditor`; the same way `useRevealTask` finds a 태스크's line.
 */
import { useEffect, useState } from "react";
import type { Heading } from "../../../convex/notePanel";

/** How far below the top of the page a heading may sit and still be the one being read. */
const READING_LINE_PX = 96;

export function editorHeadings(): HTMLElement[] {
  const body = document.querySelector('[aria-label="노트 본문"]');
  if (body === null) return [];
  return [...body.querySelectorAll<HTMLElement>("h2, h3")].filter(
    (h) => h.closest("li[data-task-id]") === null,
  );
}

/** The `index` of the last heading scrolled up to the reading line; the first until one is. */
export function useCurrentHeading(outline: Heading[] | undefined): number | null {
  const [current, setCurrent] = useState<number | null>(null);

  useEffect(() => {
    let frame = 0;
    const measure = () => {
      frame = 0;
      const headings = editorHeadings();
      let found: number | null = headings.length > 0 ? 0 : null;
      headings.forEach((h, i) => {
        if (h.getBoundingClientRect().top <= READING_LINE_PX) found = i;
      });
      setCurrent(found);
    };
    const onScroll = () => {
      if (frame === 0) frame = requestAnimationFrame(measure);
    };
    measure();
    // Capturing, so the editor's own scroll container is heard without naming it.
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      document.removeEventListener("scroll", onScroll, { capture: true });
      cancelAnimationFrame(frame);
    };
  }, [outline]);

  return current;
}
