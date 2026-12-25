/** A bar for fingers at the foot of the screen, over the on-screen keyboard or the 하단 탭, clear of the sidebar and the 대화, and under any sheet. It keeps the cursor in sight. */

import type { Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { type CSSProperties, type ReactElement, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { known } from "~/lib/known.ts";
import { scrollerOf } from "../layout/scroller.ts";

export function TouchBar({
  editor,
  leastWidth,
  className,
  children,
}: {
  editor: Editor;
  /** Under this, the screen has no room for it beside the 대화, and it goes over both. */
  leastWidth: number;
  /** How wide it is, and where across the screen. */
  className: string;
  children: ReactNode;
}): ReactElement {
  const bar = useRef<HTMLDivElement>(null);
  const keyboard = useKeyboardHeight();
  const [height, setHeight] = useState(0);
  const [{ left, right }, setAcross] = useState({ left: 0, right: 0 });
  useLayoutEffect(() => {
    const scroller = scrollerOf(editor.view.dom) ?? document.documentElement;
    const own = known(bar.current, "the bar");
    const measure = () => {
      setHeight(own.offsetHeight);
      const screen = scroller.getBoundingClientRect();
      const isRoomy = screen.width >= leastWidth;
      setAcross({ left: isRoomy ? screen.left : 0, right: isRoomy ? window.innerWidth - screen.right : 0 });
    };
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(own);
    sizes.observe(scroller);
    return () => sizes.disconnect();
  }, [editor, leastWidth]);

  useLayoutEffect(() => {
    const scroller = scrollerOf(editor.view.dom) ?? document.documentElement;
    const top = known(bar.current, "the bar").getBoundingClientRect().top - 8;
    const covered = Math.max(0, scroller.getBoundingClientRect().bottom - top);
    const giveBack = makeRoom(scroller, covered);
    const reveal = () => {
      const picked = editor.view.coordsAtPos(editor.state.selection.to, -1);
      if (picked.bottom > top && picked.top < window.innerHeight) {
        scroller.scrollBy({ top: picked.bottom - top });
      }
    };
    const onTransaction = ({ transaction }: { transaction: Transaction }) => {
      if (transaction.selectionSet || transaction.scrolledIntoView) {
        reveal();
      }
    };
    // What was just picked is often right over the keyboard, where the bar comes. Asked again when either grows.
    reveal();
    editor.on("transaction", onTransaction);
    return () => {
      editor.off("transaction", onTransaction);
      giveBack();
    };
  }, [editor, height, keyboard]);

  return createPortal(
    <div
      ref={bar}
      data-slot="touch-bar"
      style={{ "--keyboard": `${keyboard}px`, left: left + 2, right: right + 2 } as CSSProperties}
      className={`fixed bottom-[calc(max(var(--keyboard),env(safe-area-inset-bottom))+8px)] z-30 rounded-lg border border-border-strong bg-surface text-foreground shadow-popover mobile:bottom-[calc(max(var(--keyboard),var(--tabbar-height)+env(safe-area-inset-bottom))+8px)] ${className}`}
    >
      {children}
    </div>,
    document.body,
  );
}

/** The room each bar has at the end of what scrolls. One may come, in another editor, before the last has gone. */
const rooms = new WeakMap<HTMLElement, Set<{ px: number }>>();

function makeRoom(scroller: HTMLElement, px: number): () => void {
  const taken = rooms.get(scroller) ?? new Set();
  rooms.set(scroller, taken);
  const room = { px };
  const lay = () => {
    scroller.style.paddingBottom = "";
    if (taken.size === 0) {
      return;
    }
    const own = Number.parseFloat(getComputedStyle(scroller).paddingBottom);
    scroller.style.paddingBottom = `${own + Math.max(...[...taken].map((each) => each.px))}px`;
  };
  taken.add(room);
  lay();
  return () => {
    taken.delete(room);
    lay();
  };
}

/** How much of the page the on-screen keyboard covers. iOS lays it over the page; on Android the page gets shorter instead. */
function useKeyboardHeight(): number {
  const [height, setHeight] = useState(coveredHeight);
  useEffect(() => {
    const { visualViewport } = globalThis.window;
    if (!visualViewport) {
      return;
    }
    const measure = () => setHeight(coveredHeight());
    visualViewport.addEventListener("resize", measure);
    visualViewport.addEventListener("scroll", measure);
    return () => {
      visualViewport.removeEventListener("resize", measure);
      visualViewport.removeEventListener("scroll", measure);
    };
  }, []);
  return height;
}

function coveredHeight(): number {
  const { visualViewport, innerHeight } = globalThis.window;
  return visualViewport ? Math.max(0, innerHeight - visualViewport.height - visualViewport.offsetTop) : 0;
}
