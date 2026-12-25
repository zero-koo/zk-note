// 이모지 자료를 다시 만든다: `node design/emoji/build.mjs`. 출처와 라이선스는 src/lib/emoji/README.md.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const SOURCE = "https://registry.npmjs.org/emojibase-data/-/emojibase-data-18.0.0.tgz";
const SHA512 = "TPPRRYv2zPd0jKI+pTpMquwWNZXYAsC3IVsCMeg2X8y8fEzKwOks4/5bz0YavF5r6d71aGPpb6oDnUEwSLLMoA==";
/** 이보다 새 이모지는 몇 해 지난 기기에서 네모로 보인다. */
const NEWEST = 15.1;
/** emojibase 의 그룹 번호와 앱에서 부르는 이름. 2 는 피부색 같은 조각이라 없다. */
const KINDS = [
  [0, "표정"],
  [1, "사람"],
  [3, "자연"],
  [4, "음식"],
  [5, "여행"],
  [6, "활동"],
  [7, "사물"],
  [8, "기호"],
  [9, "깃발"],
];

/** 한국어 이름이 부르는 말과 멀어 다른 이모지에 밀리는 것. */
const ALSO_NAMED = { "❤️": ["하트"], "🙏": ["감사"], "✅": ["확인", "완료"], "😂": ["ㅋㅋ"] };

const temp = mkdtempSync(join(tmpdir(), "zk-note-emoji-"));
try {
  const answer = await fetch(SOURCE);
  if (!answer.ok) {
    throw new Error(`${SOURCE}: ${answer.status}`);
  }
  const archive = Buffer.from(await answer.arrayBuffer());
  if (createHash("sha512").update(archive).digest("base64") !== SHA512) {
    throw new Error("받은 자료의 해시가 다르다.");
  }
  writeFileSync(join(temp, "data.tgz"), archive);
  execFileSync("tar", ["-xzf", join(temp, "data.tgz"), "-C", temp]);
  const read = (file) => JSON.parse(readFileSync(join(temp, "package", file), "utf8"));

  const korean = read("ko/data.json");
  const english = new Map(read("en/data.json").map((entry) => [entry.hexcode, entry]));
  const shortcodes = ["en/shortcodes/github.json", "en/shortcodes/emojibase.json"].map(read);

  const listOf = (words) => [...new Set(words.map((word) => word.replaceAll("_", " ").toLowerCase()))].join("|");
  const entryOf = ({ hexcode, emoji, label, tags = [] }) => {
    const { label: englishLabel, tags: englishTags = [] } = english.get(hexcode);
    const codes = shortcodes.flatMap((codesOf) => codesOf[hexcode] ?? []);
    return [emoji, label, listOf([...(ALSO_NAMED[emoji] ?? []), englishLabel, ...codes]), listOf([...tags, ...englishTags])];
  };
  const kinds = KINDS.map(([group, name]) => ({
    name,
    emojis: korean
      .filter((entry) => entry.group === group && entry.version <= NEWEST)
      .sort((a, b) => a.order - b.order)
      .map(entryOf),
  }));

  writeFileSync(resolve(import.meta.dirname, "../../src/lib/emoji/emoji.json"), `${JSON.stringify(kinds)}\n`);
  for (const { name, emojis } of kinds) {
    console.log(name, emojis.length);
  }
} finally {
  rmSync(temp, { recursive: true });
}
