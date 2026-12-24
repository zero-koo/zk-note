/** A bar for fingers at the foot of the screen, over the on-screen keyboard or the 하단 탭. It keeps the cursor in sight. */

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { scrollerOf } from "../layout/scroller";

export function TouchBar({
  editor,
  className,
  children,
}: {
  editor: Editor;
  /** How wide it is, and where across the screen. */
  className: string;
  children: ReactNode;
}): ReactElement {
  const bar = useRef<HTMLDivElement>(null);
  const keyboard = useKeyboardHeight();
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const sizes = new ResizeObserver(() => setHeight(bar.current!.offsetHeight));
    sizes.observe(bar.current!);
    return () => sizes.disconnect();
  }, []);

  useLayoutEffect(() => {
    const scroller = scrollerOf(editor.view.dom) ?? document.documentElement;
    const top = bar.current!.getBoundingClientRect().top - 8;
    const covered = Math.max(0, scroller.getBoundingClientRect().bottom - top);
    const giveBack = makeRoom(scroller, covered);
    const reveal = () => {
      const picked = editor.view.coordsAtPos(editor.state.selection.to, -1);
      if (picked.bottom > top && picked.top < window.innerHeight) scroller.scrollBy({ top: picked.bottom - top });
    };
    const onTransaction = ({ transaction }: { transaction: Transaction }) => {
      if (transaction.selectionSet || transaction.scrolledIntoView) reveal();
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
      style={{ "--keyboard": `${keyboard}px` } as CSSProperties}
      className={`fixed inset-x-[2px] bottom-[calc(max(var(--keyboard),env(safe-area-inset-bottom))+8px)] z-50 rounded-lg border border-border-strong bg-surface text-foreground shadow-popover mobile:bottom-[calc(max(var(--keyboard),var(--tabbar-height)+env(safe-area-inset-bottom))+8px)] ${className}`}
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
    if (taken.size === 0) return;
    const own = parseFloat(getComputedStyle(scroller).paddingBottom);
    scroller.style.paddingBottom = `${own + Math.max(...[...taken].map(({ px }) => px))}px`;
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
    const { visualViewport } = window;
    if (!visualViewport) return;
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
  const { visualViewport, innerHeight } = window;
  return visualViewport ? Math.max(0, innerHeight - visualViewport.height - visualViewport.offsetTop) : 0;
}
