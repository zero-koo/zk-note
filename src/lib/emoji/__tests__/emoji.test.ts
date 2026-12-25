/** Finding an emoji by what is typed, on the names the app has. */
import { describe, expect, it } from "vitest";
import kinds from "../emoji.json" with { type: "json" };
import { type EmojiFile, emojiBeingTyped, findEmojis, readEmojis } from "../emoji.ts";

const EMOJIS = readEmojis(kinds as EmojiFile);
const found = (query: string, recent: string[] = []) => findEmojis(EMOJIS, query, recent).map(({ char }) => char);

describe("findEmojis", () => {
  it("finds by a name or a word, in 한국어 and English", () => {
    expect(found("불")[0]).toBe("🔥");
    expect(found("하트")[0]).toBe("❤️");
    expect(found("heart")[0]).toBe("❤️");
    expect(found("fire")[0]).toBe("🔥");
    expect(found("웃음")).toContain("😀");
    expect(found("smile")).toContain("😀");
    expect(found("SMILE")).toEqual(found("smile"));
    expect(found("tada")[0]).toBe("🎉");
    expect(found("heart_eyes")[0]).toBe("😍");
    expect(found("+1")[0]).toBe("👍");
    expect(found("대한민국")).toContain("🇰🇷");
  });

  it("keeps what a word finds while its last syllable is being composed", () => {
    for (const composed of ["ㅇ", "우", "웃", "웃ㅇ", "웃으", "웃음"]) {
      expect(found(composed)).toContain("😀");
    }
    // "바" on the way to "박수" takes its ㄱ before the next syllable starts, and "밗" its ㅅ too.
    for (const composed of ["바", "박", "밗", "박수"]) {
      expect(found(composed)).toContain("👏");
    }
  });

  it("finds by initial consonants", () => {
    expect(found("ㅂㅅ")).toContain("👏");
  });

  it("puts one last used before others found as well, and not before a better one", () => {
    expect(found("웃음")[0]).toBe("😀");
    expect(found("웃음", ["🤣"]).slice(0, 2)).toEqual(["🤣", "😀"]);
    expect(found("불", ["🚒"])[0]).toBe("🔥");
  });

  it("puts one named so before one the word is only another word for", () => {
    expect(found("사과")[0]).toBe("🍎");
    expect(found("사과")).toContain("🙇");
  });

  it("finds nothing for a word none goes by", () => {
    expect(found("ㅁㄴㅇㄹ")).toEqual([]);
    expect(found("")).toEqual([]);
  });
});

describe("emojiBeingTyped", () => {
  it("reads a name after a colon that starts the line or follows a space", () => {
    expect(emojiBeingTyped(":웃음")).toEqual({ from: 0, query: "웃음" });
    expect(emojiBeingTyped("좋아요 :smile")).toEqual({ from: 4, query: "smile" });
    expect(emojiBeingTyped("위\n:불")).toEqual({ from: 2, query: "불" });
    expect(emojiBeingTyped("가 :ㅎ")).toEqual({ from: 2, query: "ㅎ" });
    expect(emojiBeingTyped("가 :+1")).toEqual({ from: 2, query: "+1" });
    expect(emojiBeingTyped("가 :")).toEqual({ from: 2, query: "" });
  });

  it.each(["10:30", "https:", "https://a.b", "회의:준비", "가 :30", ":)", ":-)", ":D", ":웃음 ", ":smile:", "준비물: 우산"])(
    "reads none in %s",
    (line) => {
      expect(emojiBeingTyped(line)).toBeNull();
    },
  );
});
