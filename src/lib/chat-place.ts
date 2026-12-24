/** Where this device keeps whether the 대화 is open and which one. The next 사용자 to log in here starts without either. */
export const CHAT_OPEN_KEY = "zk-note.shell.chat";
export const CHAT_AT_KEY = "zk-note.chat.at";

export function forgetChatPlace(): void {
  localStorage.removeItem(CHAT_OPEN_KEY);
  localStorage.removeItem(CHAT_AT_KEY);
}
