/** 한글 as it is typed, to search by while a syllable is still being composed. */

const INITIALS = Array.from("ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ");
// Compound vowels and final clusters as the keys that type them, so a
// syllable still being composed ("탯" on the way to "태스") reads as the
// start of the word it becomes.
const MEDIALS = "ㅏ ㅐ ㅑ ㅒ ㅓ ㅔ ㅕ ㅖ ㅗ ㅗㅏ ㅗㅐ ㅗㅣ ㅛ ㅜ ㅜㅓ ㅜㅔ ㅜㅣ ㅠ ㅡ ㅡㅣ ㅣ".split(" ");
const FINALS = [
  "",
  ..."ㄱ ㄲ ㄱㅅ ㄴ ㄴㅈ ㄴㅎ ㄷ ㄹ ㄹㄱ ㄹㅁ ㄹㅂ ㄹㅅ ㄹㅌ ㄹㅍ ㄹㅎ ㅁ ㅂ ㅂㅅ ㅅ ㅆ ㅇ ㅈ ㅊ ㅋ ㅌ ㅍ ㅎ".split(" "),
];

/** Each 한글 syllable as `pick` makes it from its parts; anything else as it is. */
function bySyllable(text: string, pick: (initial: number, medial: number, final: number) => string): string {
  return Array.from(text)
    .map((ch) => {
      const code = ch.charCodeAt(0) - 0xac_00;
      if (code < 0 || code >= 11_172) {
        return ch;
      }
      return pick(Math.floor(code / 588), Math.floor((code % 588) / 28), code % 28);
    })
    .join("");
}

/** `text` as the keys that type it, by which a syllable still being composed is found. */
export const keystrokes = (text: string) => bySyllable(text, (i, m, f) => INITIALS[i] + MEDIALS[m] + FINALS[f]);
/** The initial consonant of each syllable: "ㅌㅅㅋ" for 태스크. */
export const initials = (text: string) => bySyllable(text, (i) => INITIALS[i]);
/** As it is compared: no capitals, no spaces. */
export const normalize = (text: string) => text.toLowerCase().replace(/\s+/gu, "");
