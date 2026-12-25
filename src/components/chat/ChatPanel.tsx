/**
 * Where the 대화 shows (DESIGN.md 「대화」): beside the screen where there is
 * room, in the right panel's place, and over it in a sheet where there is not.
 */

import { cn } from "cn";
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ariaShortcut, shortcutLabel } from "~/lib/shortcuts.ts";
import { Icon } from "../layout/icons.tsx";
import { FOCUS_RING, ICON_BUTTON } from "../layout/ui.ts";
import { readStored, writeStored } from "../layout/use-stored-open.ts";
import { Drawer, DrawerContent } from "../ui/drawer.tsx";
import { ChatList } from "./ChatList.tsx";
import { ChatPage } from "./ChatPage.tsx";
import { useChatPanel } from "./chat-panel.tsx";

/** Beside the search on every screen. Nothing for who may not have any 대화. */
export function ChatButton({ className }: { className?: string }): ReactElement | null {
  const { mayChat, isOpen, hasUnread, toggle } = useChatPanel();
  if (mayChat !== true) {
    return null;
  }
  return (
    <button
      type="button"
      data-chat-button=""
      aria-label={hasUnread ? "대화, 새 답 있음" : "대화"}
      title={`${isOpen ? "대화 닫기" : "대화 열기"} (${shortcutLabel("chat")})`}
      aria-pressed={isOpen}
      aria-keyshortcuts={ariaShortcut("chat")}
      // A press leaves the keyboard where it is, for closing to give it back there.
      onMouseDown={(e) => e.preventDefault()}
      onClick={toggle}
      className={cn(ICON_BUTTON, isOpen && "bg-selected text-foreground", className)}
    >
      <span className="relative">
        <Icon name="messageCircle" size={className === undefined ? 16 : 20} />
        {hasUnread ? (
          <span className="absolute -top-[4px] -right-[4px] size-[10px] rounded-full border-2 border-canvas bg-accent" />
        ) : null}
      </span>
    </button>
  );
}

const WIDTH_KEY = "zk-note.shell.chat-width";
const WIDTH = { least: 280, usual: 360, most: 640 };
const WIDTH_STEP = 16;

const withinWidth = (width: number) => Math.min(WIDTH.most, Math.max(WIDTH.least, Math.round(width)));

export function ChatAside(): ReactElement {
  const [width, setWidth] = useState(() => withinWidth(Number(readStored(WIDTH_KEY)) || WIDTH.usual));
  const aside = useRef<HTMLElement>(null);
  /** How far from the window's left the pointer would be at no width. */
  const grabbedFrom = useRef(0);
  const { isFocusAsked } = useChatPanel();
  // Away from the 노트 at once: what is typed before the field is ready would go into it.
  useLayoutEffect(() => {
    if (isFocusAsked()) {
      aside.current!.focus({ preventScroll: true });
    }
  }, [isFocusAsked]);
  const keep = (next: number) => {
    setWidth(withinWidth(next));
    writeStored(WIDTH_KEY, String(withinWidth(next)));
  };
  const onDrag = (e: PointerEvent<HTMLElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) {
      return;
    }
    keep(grabbedFrom.current - e.clientX);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const step = { ArrowLeft: WIDTH_STEP, ArrowRight: -WIDTH_STEP }[e.key];
    if (step === undefined) {
      return;
    }
    e.preventDefault();
    keep(aside.current!.offsetWidth + step);
  };

  return (
    <aside
      ref={aside}
      aria-label="대화"
      data-chat-panel=""
      tabIndex={-1}
      // Shrinks for the screen beside it to keep its least width, whatever was chosen in a wider window.
      className="relative flex min-w-[240px] shrink flex-col border-l bg-canvas outline-hidden"
      style={{ width }}
    >
      <div
        role="separator"
        tabIndex={0}
        aria-label="대화 폭"
        aria-orientation="vertical"
        aria-valuenow={width}
        aria-valuemin={WIDTH.least}
        aria-valuemax={WIDTH.most}
        onPointerDown={(e) => {
          e.preventDefault();
          grabbedFrom.current = e.clientX + aside.current!.offsetWidth;
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={onDrag}
        onKeyDown={onKeyDown}
        className={`absolute inset-y-0 -left-[4px] z-10 w-[8px] cursor-col-resize touch-none hover:bg-selected active:bg-selected pointer-coarse:-left-[20px] pointer-coarse:w-[20px] ${FOCUS_RING}`}
      />
      <ChatView />
    </aside>
  );
}

export function ChatSheet(): ReactElement {
  const { isOpen, close, giveFocusBack } = useChatPanel();
  const popup = useRef<HTMLDivElement>(null);
  return (
    <Drawer
      open={isOpen}
      onOpenChange={(_, { event }) => {
        // The button closes it by itself.
        const isOnButton = event.target instanceof Element && event.target.closest("[data-chat-button]") !== null;
        if (!isOnButton) {
          close();
        }
      }}
    >
      <DrawerContent
        ref={popup}
        aria-label="대화"
        data-chat-panel=""
        className="h-[calc(100%-env(safe-area-inset-top)-56px)] max-h-none"
        // Its own surface is all but the color of code.
        contentClassName="[--color-code-bg:var(--color-hover)] flex flex-1 flex-col overflow-hidden p-0 mobile:pb-0"
        // On a touch device not in the field: the keyboard would cover what is to be read.
        initialFocus={() =>
          matchMedia("(pointer: coarse)").matches ? popup.current : popup.current?.querySelector("textarea")
        }
        finalFocus={() => {
          giveFocusBack();
          return false;
        }}
      >
        <ChatView />
      </DrawerContent>
    </Drawer>
  );
}

function ChatView(): ReactElement {
  const { at } = useChatPanel();
  return at === null ? <ChatList /> : <ChatPage key={at} chatId={at} />;
}

/** The line over the list or a 대화. */
export function ChatHeader({ children }: { children: ReactNode }): ReactElement {
  const { close } = useChatPanel();
  return (
    <div className="flex h-[44px] shrink-0 items-center gap-[4px] border-b pr-[10px] pl-[16px] text-[13px] pointer-coarse:gap-[16px] pointer-coarse:pr-[16px]">
      {children}
      <button type="button" aria-label="대화 닫기" title="대화 닫기" onClick={close} className={ICON_BUTTON}>
        <Icon name="x" size={14} />
      </button>
    </div>
  );
}
