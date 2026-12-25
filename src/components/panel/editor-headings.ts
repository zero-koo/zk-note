/**
 * The open 노트's outline, read from the editor on the page: its headings,
 * outside any 태스크's line (a heading in a 태스크's detail is the
 * 태스크's, not the 노트's). Reading the page rather than the saved body
 * keeps the list, the scroll target and the current heading one source, and
 * follows typing before the save lands. It needs nothing from `NoteEditor`;
 * `useRevealTask` finds a 태스크's line the same way.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { SCREEN_SCROLLER } from "../layout/screen.ts";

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
  if (body === null) {
    return [];
  }
  return [...body.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6")].filter(
    (h) => h.closest("li[data-task-id]") === null,
  );
}

/** How short of the end the page may stop, its lengths being rounded. */
const END_SLACK_PX = 1;

/** A heading gone to that lies so near the end of the page that going there ends at the end. */
interface PickedHeading {
  heading: HTMLElement;
  screen: Element;
  /** `leftBelow` of the screen when last looked at. */
  lastLeft: number;
}

/** How far down the page can still scroll. */
function leftBelow(screen: Element): number {
  const left = screen.scrollHeight - screen.clientHeight - screen.scrollTop;
  return left <= END_SLACK_PX ? 0 : left;
}

function pickOf(heading: HTMLElement): PickedHeading | null {
  const screen = heading.closest(SCREEN_SCROLLER);
  if (screen === null) {
    return null;
  }
  const toTop =
    heading.getBoundingClientRect().top -
    screen.getBoundingClientRect().top -
    Number.parseFloat(getComputedStyle(heading).scrollMarginTop);
  const lastLeft = leftBelow(screen);
  return toTop >= lastLeft - END_SLACK_PX ? { heading, screen, lastLeft } : null;
}

/** Null once the page has turned back from the end. */
function stillPicked(pick: PickedHeading): PickedHeading | null {
  const left = leftBelow(pick.screen);
  return left > pick.lastLeft ? null : { ...pick, lastLeft: left };
}

/**
 * The last heading above the reading line. At the end of the page the ones
 * below that line can come no closer, so there it is the one gone to, or else
 * the last.
 */
function currentOf(elements: HTMLElement[], pick: PickedHeading | null): number | null {
  if (elements.length === 0) {
    return null;
  }
  const screen = elements[0].closest(SCREEN_SCROLLER);
  if (screen !== null && leftBelow(screen) === 0) {
    const picked = pick === null ? -1 : elements.indexOf(pick.heading);
    if (picked !== -1) {
      return picked;
    }
    if (screen.scrollTop > 0) {
      return elements.length - 1;
    }
  }
  let current = 0;
  elements.forEach((h, i) => {
    if (h.getBoundingClientRect().top <= READING_LINE_PX) {
      current = i;
    }
  });
  return current;
}

function read(pick: PickedHeading | null): Outline {
  const elements = headingElements();
  return {
    headings: elements.map((h) => ({
      level: Number(h.tagName.slice(1)),
      text: h.textContent?.trim() ?? "",
    })),
    current: currentOf(elements, pick),
  };
}

const same = (a: Outline, b: Outline) => JSON.stringify(a) === JSON.stringify(b);

/** Re-read on every change to the page and every scroll, at most once a frame. */
export function useEditorOutline(): Outline & { goTo: (index: number) => void } {
  const pick = useRef<PickedHeading | null>(null);
  const [outline, setOutline] = useState<Outline>(() => read(null));

  const update = useCallback(() => {
    pick.current &&= stillPicked(pick.current);
    const next = read(pick.current);
    setOutline((prev) => (same(prev, next) ? prev : next));
  }, []);

  useEffect(() => {
    let frame = 0;
    const schedule = () => {
      if (frame !== 0) {
        return;
      }
      frame = requestAnimationFrame(() => {
        frame = 0;
        update();
      });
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
  }, [update]);

  const goTo = (index: number) => {
    const heading = headingElements()[index];
    if (heading === undefined) {
      return;
    }
    pick.current = pickOf(heading);
    const reduce = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    heading.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
    // At the end already, nothing scrolls to say so.
    update();
  };

  return { ...outline, goTo };
}
