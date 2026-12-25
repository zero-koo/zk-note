/**
 * The 대화 that stays open beside every screen (zk-note#63, DESIGN.md 「대화」):
 * whether it is open, which 대화 it is at, and what is written in it and not
 * yet sent. All of it outlives the screen, the panel being closed, the page,
 * and the change between the panel of a wide screen and the sheet of a narrow
 * one.
 */

import type { TiptapEditorHTMLElement } from "@tiptap/core";
import { useMutation } from "convex/react";
import {
  createContext,
  type ReactElement,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { CHAT_AT_KEY, CHAT_OPEN_KEY, isUnsentKept, keepUnsent, keptUnsent } from "~/lib/chat-place.ts";
import { useQuery, useQueryResult } from "~/lib/query-cache.tsx";
import { guardReload } from "~/lib/reload.ts";
import { api } from "../../../convex/_generated/api.js";
import type { Doc, Id } from "../../../convex/_generated/dataModel.js";
import { useDrafts } from "../drafts/drafts-context.ts";
import { useIsMobile } from "../layout/use-mobile.ts";
import { readStored, writeStored } from "../layout/use-stored-open.ts";
import { preloadBotText } from "./BotWords.tsx";

/** What is written to one 대화, or to the one it would start. */
export interface Unsent {
  text: string;
  state: "writing" | "sending" | "failed";
}
const NOTHING: Unsent = { text: "", state: "writing" };
const NEW = "new";

/**
 * Focus in these is on its way somewhere, not where the 사용자 was. A button
 * that opens a menu, a window or the 대화 is so when pressed with the mouse,
 * which leaves no focus ring on it.
 */
const PASSED_THROUGH =
  "[data-chat-panel], [role=dialog], [role=alertdialog], [role=menu], :is([data-chat-button], [aria-haspopup]):not(:focus-visible)";

interface ChatPanel {
  /** Whether this 사용자 may have any 대화. Undefined until known. */
  mayChat: boolean | undefined;
  isOpen: boolean;
  /** The 대화 shown, or null for the list of them. */
  at: string | null;
  /** The 봇 has answered where the 사용자 is not looking. */
  hasUnread: boolean;
  goTo: (chatId: string | null) => void;
  open: (chatId?: string) => void;
  close: () => void;
  toggle: () => void;
  /** Whether the 사용자 asked for the panel, or for another 대화 in it, and no field has had the keyboard since. */
  isFocusAsked: () => boolean;
  /** Whether the field to write in is to have the keyboard now. Once for each time it is asked. */
  takesFocus: () => boolean;
  /** Puts the keyboard back where it was outside the panel, at the same place in the text, unless it is elsewhere by now. */
  giveFocusBack: () => void;
}

/** Apart from the panel, so that a letter typed renders the field alone. */
interface UnsentTexts {
  unsentTo: (chatId: string | undefined) => Unsent;
  write: (chatId: string | undefined, text: string) => void;
  send: (chatId: Id<"chats"> | undefined) => Promise<void>;
  /** A 대화 is deleted, and what was written to it with it. */
  drop: (chatId: string) => void;
}

const ChatPanelContext = createContext<ChatPanel | null>(null);
const UnsentContext = createContext<UnsentTexts | null>(null);

export function useChatPanel(): ChatPanel {
  const panel = useContext(ChatPanelContext);
  if (panel === null) {
    throw new Error("useChatPanel needs a <ChatPanelProvider> above it");
  }
  return panel;
}

export function useUnsentTexts(): UnsentTexts {
  const texts = useContext(UnsentContext);
  if (texts === null) {
    throw new Error("useUnsentTexts needs a <ChatPanelProvider> above it");
  }
  return texts;
}

export const isUnread = (chat: Doc<"chats">): boolean => (chat.answeredAt ?? 0) > (chat.readAt ?? 0);

const chatButton = () => document.querySelector<HTMLElement>("[data-chat-button]");
const isInPanel = (element: Element | null) => Boolean(element?.closest("[data-chat-panel]"));
/** Focus is in the panel, or was in what is no longer on the page. */
const isFocusFree = () => document.activeElement === document.body || isInPanel(document.activeElement);

export function ChatPanelProvider({ children }: { children: ReactNode }): ReactElement {
  const { userId } = useDrafts();
  const { value: isAllowed, isFromDevice } = useQueryResult(api.chats.isAllowed, {});
  // A no from this device may be from before the 사용자 was let in.
  const mayChat = isFromDevice && isAllowed === false ? undefined : isAllowed;
  const chats = useQuery(api.chats.list, mayChat === true ? {} : "skip");
  const sendTo = useMutation(api.chats.send);
  const mobile = useIsMobile();
  // The sheet covers the screen, so an app that starts on a phone starts without it.
  const [isOpen, setIsOpen] = useState(() => !mobile && readStored(CHAT_OPEN_KEY) === "open");
  const [at, setAt] = useState<string | null>(() => readStored(CHAT_AT_KEY) || null);
  const [unsent, setUnsent] = useState<Readonly<Record<string, Unsent>>>(() =>
    Object.fromEntries(keptUnsent(userId).map(([chat, text]) => [chat, { text, state: "writing" }])),
  );
  const focusAsked = useRef(false);
  const focusWas = useRef<HTMLElement | null>(null);

  // An answer can come after the session ended and its place was forgotten.
  const isGone = useRef(false);
  useEffect(() => {
    isGone.current = false;
    return () => {
      isGone.current = true;
    };
  }, []);
  const goTo = useCallback((chatId: string | null) => {
    if (isGone.current) {
      return;
    }
    focusAsked.current = true;
    setAt(chatId);
    writeStored(CHAT_AT_KEY, chatId ?? "");
  }, []);

  useEffect(() => {
    if (mayChat === true) {
      preloadBotText();
    }
  }, [mayChat]);

  const unread = chats?.find(isUnread);
  const isAtUnread = chats?.some((chat) => chat._id === at && isUnread(chat)) === true;
  const open = useCallback(
    (chatId?: string) => {
      const active = document.activeElement;
      if (!active?.closest(PASSED_THROUGH)) {
        focusWas.current = active instanceof HTMLElement && active !== document.body ? active : null;
      }
      focusAsked.current = true;
      if (!mobile) {
        writeStored(CHAT_OPEN_KEY, "open");
      }
      setIsOpen(true);
      // The mark on the button is why it was pressed.
      const target = chatId ?? (isAtUnread ? undefined : unread?._id);
      if (target !== undefined) {
        goTo(target);
      }
    },
    [mobile, isAtUnread, unread?._id, goTo],
  );

  // The panel stays open while the 사용자 goes from one 노트 to the next.
  useEffect(() => {
    const onFocus = ({ target }: FocusEvent) => {
      if (target instanceof HTMLElement && target.closest(PASSED_THROUGH) === null) {
        focusWas.current = target;
      }
    };
    document.addEventListener("focusin", onFocus);
    return () => document.removeEventListener("focusin", onFocus);
  }, []);

  const giveFocusBack = useCallback(() => {
    if (!isFocusFree()) {
      return;
    }
    const was: TiptapEditorHTMLElement | null = focusWas.current;
    if (!was?.isConnected) {
      chatButton()?.focus({ preventScroll: true });
    }
    // Focused as a mere element, an editor starts at its first letter.
    else if (was.editor) {
      was.editor.view.focus();
    } else {
      was.focus({ preventScroll: true });
    }
  }, []);
  const close = useCallback(() => {
    if (!mobile) {
      writeStored(CHAT_OPEN_KEY, "closed");
    }
    // The sheet gives the keyboard back itself, once it is gone.
    if (!mobile && isInPanel(document.activeElement)) {
      giveFocusBack();
    }
    setIsOpen(false);
  }, [mobile, giveFocusBack]);

  const isFocusAsked = useCallback(() => focusAsked.current, []);
  const takesFocus = useCallback(() => {
    const isAsked = focusAsked.current;
    focusAsked.current = false;
    // On a touch device the keyboard would cover what is to be read.
    return isAsked && isFocusFree() && !globalThis.matchMedia("(pointer: coarse)").matches;
  }, []);

  const latest = useRef({ unsent, at });
  useEffect(() => {
    latest.current = { unsent, at };
  });
  const put = useCallback(
    (key: string, value: Partial<Unsent>) => setUnsent((all) => ({ ...all, [key]: { ...(all[key] ?? NOTHING), ...value } })),
    [],
  );
  const setText = useCallback(
    (key: string, text: string) => {
      keepUnsent(userId, key, text);
      put(key, { text, state: "writing" });
    },
    [userId, put],
  );
  const texts = useMemo(
    (): UnsentTexts => ({
      unsentTo: (chatId) => unsent[chatId ?? NEW] ?? NOTHING,
      write: (chatId, text) => setText(chatId ?? NEW, text),
      send: async (chatId) => {
        const key = chatId ?? NEW;
        // What the pressed button was drawn from: `latest` is behind it until effects have run, and would still say "sending".
        const { text, state } = unsent[key] ?? NOTHING;
        if (text.trim() === "" || state === "sending") {
          return;
        }
        put(key, { state: "sending" });
        try {
          const sentTo = await sendTo({ chatId, text });
          // Another tab may have written something else to the same 대화 since.
          if (isUnsentKept(userId, key, text)) {
            keepUnsent(userId, key, "");
          }
          put(key, NOTHING);
          if (chatId === undefined && latest.current.at === null) {
            goTo(sentTo);
          }
        } catch {
          put(key, { state: "failed" });
        }
      },
      drop: (chatId) => {
        setText(chatId, "");
        if (latest.current.at === chatId) {
          goTo(null);
        }
      },
    }),
    [unsent, userId, put, setText, sendTo, goTo],
  );
  // The field may not be on the page, so `data-lost-on-reload` would miss it.
  // One being sent would be there to send again though the server has it.
  useEffect(() => {
    const isSafeToGo = () =>
      Object.entries(latest.current.unsent).every(
        ([chat, { text, state }]) => state !== "sending" && (text.trim() === "" || isUnsentKept(userId, chat, text)),
      );
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!isSafeToGo()) {
        event.preventDefault();
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    const release = guardReload(async () => isSafeToGo());
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      release();
    };
  }, [userId]);

  const hasUnread = chats?.some((chat) => isUnread(chat) && !(isOpen && chat._id === at)) === true;
  const panel = useMemo(
    (): ChatPanel => ({
      mayChat,
      // Until that is known its place is kept, or the screen beside it would jump.
      isOpen: isOpen && mayChat !== false,
      at,
      hasUnread,
      goTo,
      open,
      close,
      toggle: () => (isOpen ? close() : open()),
      isFocusAsked,
      takesFocus,
      giveFocusBack,
    }),
    [mayChat, isOpen, at, hasUnread, goTo, open, close, isFocusAsked, takesFocus, giveFocusBack],
  );
  return (
    <ChatPanelContext.Provider value={panel}>
      <UnsentContext.Provider value={texts}>{children}</UnsentContext.Provider>
    </ChatPanelContext.Provider>
  );
}
