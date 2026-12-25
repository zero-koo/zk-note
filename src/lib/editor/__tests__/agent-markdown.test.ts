/**
 * What an agent writes in Markdown (`convex/markdownRead.ts`, ADR-0035) is
 * what the editor would have stored, and what it reads
 * (`convex/markdownWrite.ts`) is written back as the same blocks.
 */
import { describe, expect, it } from "vitest";
import { markdownToBlocks, overflowProblem } from "../../../../convex/markdownRead.ts";
import { blocksToMarkdown, looksSame, notInMarkdown } from "../../../../convex/markdownWrite.ts";
import { type DocNode, knowingTones } from "../../../../convex/noteDoc.ts";
import { noteExtensions, storedDoc } from "../extensions.ts";
import { openEditor } from "./editor.ts";

/** Every block and mark the editor has that Markdown can say. */
const EVERYTHING = `# 제목 1

###### 제목 6

**굵게** *기울임* ~~취소선~~ <u>밑줄</u> \`코드\` ***~~모두~~*** [링크](https://example.com/a?b=1&c=2 "설명")
둘째 줄 https://example.com/x_y_z [[회의록]] ![그림](https://example.com/a.png)

- 하나
  1. 안쪽
     - 더 안쪽
  2. 안쪽 둘

     이어지는 문단
- [ ] 준비물
- [x] 챙김

7. 일곱
8. 여덟

> 인용
>
> - 목록

\`\`\`ts
const a = \`\${b}\`;

// 끝
\`\`\`

\`\`\`
이름 없는 코드
\`\`\`

---

| 왼쪽 | 가운데 | 오른쪽 | 없음 |
| :-- | :-: | --: | --- |
| **a** | \`b \\| c\` | 1 |  |
| 줄<br>바꿈 | x | 2 | y |`;

describe("Markdown an agent writes", () => {
  it("is stored exactly as the editor stores it once opened", () => {
    const editor = openEditor({ extensions: noteExtensions(), content: "" });
    const content = [...markdownToBlocks(EVERYTHING), { type: "paragraph" }];
    editor.schema.nodeFromJSON({ type: "doc", content }).check();

    editor.commands.setContent({ type: "doc", content });

    expect(JSON.parse(storedDoc(editor)).content).toEqual(knowingTones(content));
  });

  it("is read back as it was written", () => {
    expect(blocksToMarkdown(markdownToBlocks(EVERYTHING))).toBe(EVERYTHING);
  });
});

/** A repeatable stream of choices, so a failure can be run again by its number. */
function chooser(seed: number) {
  let state = seed;
  const next = (below: number) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345 + 2 ** 32) % 2 ** 32;
    return Math.floor((state / 2 ** 32) * below);
  };
  return { next, pick: <T>(from: readonly T[]): T => from[next(from.length)] };
}

const SAYINGS = [
  ..."*_`~[]()<>#+-=|!&\\.:1".split(""),
  ..." \n가a는".split(""),
  ...["- ", "1. ", "2) ", "# ", "[ ] ", "[x] ", "---", "```", "~~", "**", "<br>", "<u>", "</u>", "&amp;", "&#32;", "  "],
  ...["https://a.b/c_d_e", "snake_case", "zk-note#12", "[[이름]]", "[a](https://b.c)", "(주)", "글자", "word", "12. 25. "],
];

/** Blocks the editor's schema allows, of text chosen to be taken for Markdown. */
function anyBlocks(seed: number): DocNode[] {
  const { next, pick } = chooser(seed);
  const some = <T>(most: number, make: () => T): T[] => Array.from({ length: next(most + 1) }, make);
  const link = (): NonNullable<DocNode["marks"]>[number] => ({
    type: "link",
    attrs: {
      href: pick(["https://a.b/c", "https://a.b/(c) d", "mailto:a@b.c", 'https://a.b/?q=*x*&amp;"']),
      title: pick([null, '제목 "a" *b*']),
    },
  });
  const inline = (): DocNode[] =>
    some(5, (): DocNode => {
      const kind = next(12);
      if (kind === 0) {
        return { type: "hardBreak" };
      }
      if (kind === 1) {
        return { type: "wikiLink", attrs: { target: pick(["회의록", "a|b", "*x* (y)"]), noteId: "n1" } };
      }
      if (kind === 2) {
        return { type: "image", attrs: { src: "https://a.b/c.png", alt: pick([null, "[가] *나*"]), title: null } };
      }
      const text = Array.from({ length: next(4) + 1 }, () => pick(SAYINGS)).join("");
      if (kind === 3) {
        return { type: "text", text: text.replace(/\n/gu, ""), marks: [{ type: "code" }] };
      }
      const marks = ["bold", "italic", "strike", "underline"].filter(() => next(5) === 0).map((type) => ({ type }));
      return { type: "text", text, marks: next(8) === 0 ? [link(), ...marks] : marks };
    }).filter(({ type, text }) => type !== "text" || text !== "");
  const paragraph = (): DocNode => ({ type: "paragraph", content: inline() });
  const blocks = (depth: number, least: number): DocNode[] => [
    ...some(3, () => block(depth)),
    ...Array.from({ length: least }, paragraph),
  ];
  const block = (depth: number): DocNode => {
    const kind = next(depth > 2 ? 5 : 9);
    if (kind === 0) {
      return { type: "heading", attrs: { level: next(6) + 1 }, content: inline() };
    }
    if (kind === 1) {
      const text = Array.from({ length: next(5) }, () => pick(SAYINGS)).join("");
      return {
        type: "codeBlock",
        attrs: { language: pick([null, "ts"]) },
        content: text === "" ? [] : [{ type: "text", text }],
      };
    }
    if (kind === 2) {
      return { type: "horizontalRule" };
    }
    if (kind < 5) {
      return paragraph();
    }
    if (kind === 5) {
      return { type: "blockquote", content: blocks(depth + 1, 1) };
    }
    if (kind === 6) {
      const aligns = Array.from({ length: next(3) + 1 }, () => pick([null, "left", "center", "right"]));
      const row = (type: string): DocNode => ({
        type: "tableRow",
        content: aligns.map((align) => ({
          type,
          attrs: { colspan: 1, rowspan: 1, colwidth: null, align },
          content: [paragraph()],
        })),
      });
      return { type: "table", content: [row("tableHeader"), ...some(2, () => row("tableCell"))] };
    }
    const items = Array.from({ length: next(3) + 1 }, () => ({
      type: "listItem",
      attrs: { checked: pick([null, null, true, false]) },
      content: [paragraph(), ...(next(3) === 0 ? blocks(depth + 1, 0) : [])],
    }));
    if (kind === 7) {
      return { type: "bulletList", content: items };
    }
    return { type: "orderedList", attrs: { start: pick([1, 1, 0, 9]), type: null }, content: items };
  };
  return blocks(0, 1);
}

describe("any blocks the editor can hold, but what Markdown cannot say", () => {
  it("look the same once an agent has read them and written them back", () => {
    for (let seed = 1; seed <= 500; seed++) {
      const blocks = anyBlocks(seed);
      const markdown = blocksToMarkdown(blocks);
      const again = markdownToBlocks(markdown);
      // Two that look the same may be built otherwise. When they do not, this shows where they part.
      const read = looksSame(again, blocks) ? blocks : again;
      expect({ seed, markdown, blocks: read }).toEqual({ seed, markdown, blocks });
      expect(notInMarkdown(blocks)).toEqual([]);
    }
  });
});

it("keeps a # a heading ends in", () => {
  const heading = [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "C #" }] }];
  expect(markdownToBlocks(blocksToMarkdown(heading))).toEqual(heading);
});

describe("Blocks that differ in one thing", () => {
  it.each([
    ["- [ ] 글", "- [x] 글"],
    ["- 글", "- [ ] 글"],
    ["# 글", "## 글"],
    ["1. 글", "2. 글"],
    ["| a |\n| :-- |", "| a |\n| --: |"],
    ["```ts\na\n```", "```js\na\n```"],
    ['[글](https://a.b "가")', '[글](https://a.b "나")'],
    ["**글**", "*글*"],
  ])("do not look the same: %s, %s", (a, b) => {
    expect(looksSame(markdownToBlocks(a), markdownToBlocks(b))).toBe(false);
  });
});

describe("What agents write otherwise than CommonMark has it", () => {
  it("reads --- right under a line as a divider", () => {
    expect(markdownToBlocks("글\n---\n끝").map(({ type }) => type)).toEqual(["paragraph", "horizontalRule", "paragraph"]);
  });

  it.each([
    ["| a | b |\n| --- | --- |\n| `x|y` | 1 |", true],
    ["> | a | b |\n> | --- | --- |\n> | x | y | z |", true],
    ["| a | b |\n| --- | --- |\n| `x\\|y` | 1 |", false],
    ["a | b\n--- | ---\n1 | 2", false],
    ["| a | b |\n| --- | --- |\n| 1 |\n\n글 | 글 | 글", false],
  ])("tells a table that would lose a cell: %s", (markdown, isLost) => {
    expect(overflowProblem(markdown) !== null).toBe(isLost);
  });
});
