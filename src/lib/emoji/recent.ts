/** The emoji last put in on this device, newest first. */

const KEY = "zk-note.recent-emoji";
/** Three rows of `EmojiPanel`. */
const KEPT = 21;

export function recentEmojis(): string[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(kept) ? kept.filter((char) => typeof char === "string") : [];
  } catch {
    return [];
  }
}

export function rememberEmoji(char: string): void {
  try {
    localStorage.setItem(KEY, JSON.stringify([char, ...recentEmojis().filter((other) => other !== char)].slice(0, KEPT)));
  } catch (error) {
    console.warn("최근에 쓴 이모지를 이 기기에 남기지 못했습니다:", error);
  }
}

export const forgetRecentEmojis = (): void => localStorage.removeItem(KEY);
