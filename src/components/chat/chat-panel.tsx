/**
 * The 대화 that stays open beside every screen (zk-note#63, DESIGN.md 「대화」):
 * whether it is open, which 대화 it is at, and what is written in it and not
 * yet sent. All of it outlives the screen, the panel being closed, and the
 * change between the panel of a wide screen and the sheet of a narrow one.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import type { TiptapEditorHTMLElement } from "@tiptap/core";
import { useMutation } from "convex/react";
import { api } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { useQuery } from "~/lib/query-cache";
import { guardReload } from "~/lib/reload";
import { readStored, writeStored } from "../layout/use-stored-open";
import { useIsMobile } from "../layout/use-mobile";

export const CHAT_OPEN_KEY = "zk-note.shell.chat";
export const CHAT_AT_KEY = "zk-note.chat.at";

/** What is written to one 대화, or to the one it would start. */
export interface Unsent {
  text: string;
  state: "writing" | "sending" | "failed";
}
const NOTHING: Unsent = { text: "", state: "writing" };
const NEW = "new";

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
  /** Whether the field to write in is to have the keyboard, asked as it appears. */
  takesFocus: () => boolean;
  /** Puts the keyboard back where it was as the panel opened, at the same place in the text. */
  giveFocusBack: () => void;
  unsentTo: (chatId: string | undefined) => Unsent;
  write: (chatId: string | undefined, text: string) => void;
  send: (chatId: Id<"chats"> | undefined) => Promise<void>;
}

const ChatPanelContext = createContext<ChatPanel | null>(null);

export function useChatPanel(): ChatPanel {
  const panel = useContext(ChatPanelContext);
  if (panel === null) throw new Error("useChatPanel needs a <ChatPanelProvider> above it");
  return panel;
}

export const isUnread = (chat: Doc<"chats">): boolean => (chat.answeredAt ?? 0) > (chat.readAt ?? 0);

const chatButton = () => document.querySelector<HTMLElement>("[data-chat-button]");

export function ChatPanelProvider({ children }: { children: ReactNode }): ReactElement {
  const mayChat = useQuery(api.chats.isAllowed, {});
  const chats = useQuery(api.chats.list, mayChat === true ? {} : "skip");
  const sendTo = useMutation(api.chats.send);
  const mobile = useIsMobile();
  // The sheet covers the screen, so an app that starts on a phone starts without it.
  const [isOpen, setIsOpen] = useState(() => !mobile && readStored(CHAT_OPEN_KEY) === "open");
  const [at, setAt] = useState<string | null>(() => readStored(CHAT_AT_KEY) || null);
  const [unsent, setUnsent] = useState<Readonly<Record<string, Unsent>>>({});
  const focusWas = useRef<HTMLElement | null>(null);
  const wantsFocus = useRef(false);

  const goTo = useCallback((chatId: string | null) => {
    wantsFocus.current = true;
    setAt(chatId);
    writeStored(CHAT_AT_KEY, chatId ?? "");
  }, []);

  const unread = chats?.find(isUnread);
  const isAtUnread = chats?.some((chat) => chat._id === at && isUnread(chat)) === true;
  const open = useCallback(
    (chatId?: string) => {
      focusWas.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      wantsFocus.current = true;
      if (!mobile) writeStored(CHAT_OPEN_KEY, "open");
      setIsOpen(true);
      // The mark on the button is why it was pressed.
      const target = chatId ?? (isAtUnread ? undefined : unread?._id);
      if (target !== undefined) goTo(target);
    },
    [mobile, isAtUnread, unread?._id, goTo],
  );

  const giveFocusBack = useCallback(() => {
    const was: TiptapEditorHTMLElement | null = focusWas.current;
    if (was === null || !was.isConnected || was === document.body) chatButton()?.focus({ preventScroll: true });
    // Focused as a mere element, an editor starts at its first letter.
    else if (was.editor) was.editor.view.focus();
    else was.focus({ preventScroll: true });
  }, []);
  const close = useCallback(() => {
    if (!mobile) writeStored(CHAT_OPEN_KEY, "closed");
    // The sheet gives the keyboard back itself, once it is gone.
    if (!mobile && document.activeElement?.closest("[data-chat-panel]")) giveFocusBack();
    setIsOpen(false);
  }, [mobile, giveFocusBack]);

  const takesFocus = useCallback(() => {
    const wanted = wantsFocus.current;
    wantsFocus.current = false;
    // On a touch device the keyboard would cover what is to be read.
    return wanted && !window.matchMedia("(pointer: coarse)").matches;
  }, []);

  const latest = useRef({ unsent, at });
  useEffect(() => {
    latest.current = { unsent, at };
  });
  const put = useCallback(
    (key: string, value: Partial<Unsent>) => setUnsent((all) => ({ ...all, [key]: { ...(all[key] ?? NOTHING), ...value } })),
    [],
  );
  const write = useCallback(
    (chatId: string | undefined, text: string) => put(chatId ?? NEW, { text, state: "writing" }),
    [put],
  );
  const send = useCallback(
    async (chatId: Id<"chats"> | undefined) => {
      const key = chatId ?? NEW;
      const { text, state } = latest.current.unsent[key] ?? NOTHING;
      if (text.trim() === "" || state === "sending") return;
      put(key, { state: "sending" });
      try {
        const sentTo = await sendTo({ chatId, text });
        put(key, NOTHING);
        if (chatId === undefined && latest.current.at === null) goTo(sentTo);
      } catch {
        put(key, { state: "failed" });
      }
    },
    [sendTo, put, goTo],
  );
  // The field may not be on the page, so `data-lost-on-reload` would miss it.
  useEffect(() => guardReload(async () => Object.values(latest.current.unsent).every(({ text }) => text.trim() === "")), []);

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
      takesFocus,
      giveFocusBack,
      unsentTo: (chatId) => unsent[chatId ?? NEW] ?? NOTHING,
      write,
      send,
    }),
    [mayChat, isOpen, at, hasUnread, goTo, open, close, takesFocus, giveFocusBack, unsent, write, send],
  );
  return <ChatPanelContext.Provider value={panel}>{children}</ChatPanelContext.Provider>;
}
