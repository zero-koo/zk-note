/**
 * What a 노트 document is written as (`.md` export). The expected markdown is
 * what GitHub, Obsidian and VS Code all render as the 노트 shows it.
 */

import type { JSONContent } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { linkName } from "../../../../convex/noteDoc.ts";
import { noteExtensions } from "../extensions.ts";
import { toMarkdown } from "../markdown.ts";
import { syncLinkNames } from "../wiki-link.ts";
import { openEditor } from "./editor.ts";
import { IMAGE, link, TABLE, task, tasks } from "./html.ts";

function md(html: string): string {
  const editor = openEditor({ extensions: noteExtensions(), content: html });
  return toMarkdown(editor.getJSON()).trimEnd();
}

const p = (text: string) => `<p>${text}</p>`;
/** A 표 whose first row is the header. Each cell is its HTML. */
const table = (...rows: string[][]) =>
  `<table>${rows
    .map((cells, i) => `<tr>${cells.map((c) => (i === 0 ? `<th>${c}</th>` : `<td>${c}</td>`)).join("")}</tr>`)
    .join("")}</table>`;

describe("태스크", () => {
  it("writes title and done-ness, and never the id", () => {
    expect(md(tasks(task("끝난 일", { id: "t1", done: true }), task("그냥 줄")))).toBe("- [x] 끝난 일\n\n- [ ] 그냥 줄");
  });

  it("nests a 태스크 under its parent", () => {
    expect(md(tasks(task("부모", { id: "p" }, tasks(task("자식", { id: "c" })))))).toBe("- [ ] 부모\n\n  - [ ] 자식");
  });
});

describe("줄 첫머리", () => {
  const line = (text: string) =>
    toMarkdown({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] }).trimEnd();

  it("keeps a paragraph that looks like a list or code a paragraph", () => {
    expect(line("1) 항목")).toBe("1\\) 항목");
    expect(line("    들여쓴 글")).toBe("들여쓴 글");
  });

  it("writes a line break inside the text as a space", () => {
    expect(line("가\n- 나")).toBe("가 - 나");
  });
});

describe("노트 링크 (ADR-0011)", () => {
  it("keeps what looks like a tag in the name", () => {
    expect(md(p(link("Array&lt;string&gt; 정리")))).toBe("[[Array&lt;string> 정리]]");
  });

  it("writes the name, and never the id", () => {
    expect(md(p(`어제 쓴 ${link("회의록", "k57abc")} 과 ${link("손으로")} 을 보자.`))).toBe(
      "어제 쓴 [[회의록]] 과 [[손으로]] 을 보자.",
    );
  });

  it("keeps a link inside a later paragraph in that paragraph", () => {
    expect(md(p(`앞 문단의 ${link("가", "a1")}`) + p(`뒤 문단의 ${link("나", "b2")} 와 ${link("다")}`) + p("끝 문단"))).toBe(
      "앞 문단의 [[가]]\n\n뒤 문단의 [[나]] 와 [[다]]\n\n끝 문단",
    );
  });

  it("writes the target's current title after a rename, without brackets", () => {
    const editor = openEditor({
      extensions: noteExtensions(),
      content: `<p>${link("옛 이름", "a1")} 와 ${link("그대로", "b2")}</p>`,
    });

    syncLinkNames(
      editor,
      new Map([
        ["a1", "배열 [[0]] 정리"],
        ["b2", "그대로"],
      ]),
    );

    expect(toMarkdown(editor.getJSON()).trimEnd()).toBe("[[배열 0 정리]] 와 [[그대로]]");
    expect(linkName("배열 [[0]] 정리")).toBe("배열 0 정리");
  });

  it("does not turn into a web link when brackets follow", () => {
    expect(md(p(`${link("회의록", "a1")}(어제)`))).toBe("[[회의록]]\\(어제)");
  });
});

describe("표", () => {
  it("keeps a table after an 이미지 on its own lines", () => {
    // A block-level image is written without closing its block, which glued
    // the next line onto it and turned a table into paragraph text.
    expect(md(IMAGE + TABLE)).toBe(
      ["![스크린샷](https://example.convex.cloud/storage/abc)", "", "| 항목 | 값 |", "| --- | --- |", "| 가 | 1 |"].join(
        "\n",
      ),
    );
  });

  it("writes a cell that holds only a 노트 링크 or an 이미지, and an empty one", () => {
    expect(md(table([p("a"), p("b"), p("c")], [p(link("회의록", "a1")), IMAGE, p("")]) + p("뒤"))).toBe(
      [
        "| a | b | c |",
        "| --- | --- | --- |",
        "| [[회의록]] | ![스크린샷](https://example.convex.cloud/storage/abc) |  |",
        "",
        "뒤",
      ].join("\n"),
    );
  });

  it("escapes | in text, code, a link's name and an image's alt", () => {
    expect(
      md(table([p("a|b"), p(link("노|트", "a1"))], [p("<code>c|d</code>"), p('<img src="https://x/i" alt="e|f">')])),
    ).toBe(["| a\\|b | [[노\\|트]] |", "| --- | --- |", "| `c\\|d` | ![e\\|f](https://x/i) |"].join("\n"));
  });

  it("writes a line break in a cell as <br>", () => {
    expect(md(table([p("a")], [p("x<br>y")]))).toBe("| a |\n| --- |\n| x<br>y |");
  });

  const COLUMN = '<col style="min-width: 25px;">';
  const htmlTable = (columns: number, ...rows: string[]) =>
    `<table style="min-width: ${25 * columns}px;"><colgroup>${COLUMN.repeat(columns)}</colgroup><tbody>${rows
      .map((cells) => `<tr>${cells}</tr>`)
      .join("")}</tbody></table>`;
  const cell = (tag: "th" | "td", content: string) => `<${tag} colspan="1" rowspan="1">${content}</${tag}>`;

  it("writes a table with checkboxes in a cell as HTML, each with its state as text", () => {
    const list = tasks(task("끝난 일", { id: "t1", done: true }, p("메모")), task("남은 일", { id: "t2" }));

    expect(md(table([p("a")], [list]) + p("뒤"))).toBe(
      `${htmlTable(
        1,
        cell("th", "<p>a</p>"),
        cell(
          "td",
          '<ul class="tight" data-tight="true"><li><p>[x] 끝난 일</p><p>메모</p></li><li><p>[ ] 남은 일</p></li></ul>',
        ),
      )}\n\n뒤`,
    );
  });

  it("writes a table with several lines in a cell as HTML, without the id of a 노트 링크", () => {
    expect(md(table([p("a")], [p("x") + p(link("회의록", "a1"))]))).toBe(
      htmlTable(1, cell("th", "<p>a</p>"), cell("td", "<p>x</p><p>[[회의록]]</p>")),
    );
  });

  it("keeps a blank line in a cell's code from ending the table", () => {
    expect(md(table([p("a")], ["<pre><code>x\n\ny</code></pre>"]))).toBe(
      htmlTable(1, cell("th", "<p>a</p>"), cell("td", "<pre><code>x&#10;&#10;y</code></pre>")),
    );
  });
});

describe("글", () => {
  it("writes a line break as one, in any paragraph, heading or quote", () => {
    expect(md(`${p("위") + p("아래<br>줄")}<h2>큰<br>제목</h2><blockquote>${p("인<br>용")}</blockquote>`)).toBe(
      "위\n\n아래<br>줄\n\n## 큰<br>제목\n\n> 인<br>용",
    );
  });

  it("does not make a list of lines that start with a dash after a line break", () => {
    expect(md(p("할 일<br>- 하나<br>- 둘"))).toBe("할 일<br>- 하나<br>- 둘");
  });

  it("keeps an 이미지 in the middle of a later paragraph where it is", () => {
    expect(md(p("앞") + p('뒤 <img src="https://x/i" alt="그림"> 끝'))).toBe("앞\n\n뒤 ![그림](https://x/i) 끝");
  });

  it("keeps every character of a line that ends in bold", () => {
    expect(md(`<h2>할 일 <strong>굵게</strong></h2>${tasks(task("장 보기 <em>꼭</em>"))}${p("셋째 <s>취소</s>")}`)).toBe(
      "## 할 일 **굵게**\n\n- [ ] 장 보기 *꼭*\n\n셋째 ~~취소~~",
    );
  });

  it("writes a bare address without escaping it", () => {
    const url = "https://x.com/_next/a~b?q=1";
    expect(md(p(`<a href="${url}">${url}</a>`))).toBe(`<${url}>`);
  });

  it("shows HTML and entities written as text", () => {
    expect(md(p("&lt;b&gt; &amp;nbsp; R&amp;D"))).toBe("&lt;b&gt; &amp;nbsp; R&D");
  });

  it("fences code that holds a fence with a longer one", () => {
    expect(md('<pre><code class="language-markdown">```ts\nx\n```</code></pre>')).toBe("````markdown\n```ts\nx\n```\n````");
  });

  it("refuses a document it cannot read instead of writing part of it", () => {
    const doc: JSONContent = { type: "doc", content: [{ type: "사라진블록" }] };
    expect(() => toMarkdown(doc)).toThrow();
  });
});
