/**
 * `.md` export (#13): a 노트 document written out as markdown. A 태스크
 * checkbox and a 노트 link carry their id as a comment after them.
 */
import { describe, it, expect } from "vitest";
import { Editor } from "@tiptap/core";
import { toMarkdown } from "../markdown";
import { noteExtensions } from "../extensions";
import { linkName, syncLinkNames } from "../wiki-link";
import { IMAGE, TABLE, link, task, tasks } from "./html";

function md(html: string): string {
  const editor = new Editor({ extensions: noteExtensions(), content: html });
  return toMarkdown(editor.getJSON()).trimEnd();
}

describe("태스크", () => {
  it("writes the id on the checkbox's line", () => {
    expect(md(tasks(task("장보기", { id: "abc123" })))).toBe("- [ ] 장보기 <!-- task:abc123 -->");
  });

  it("writes done-ness and leaves the comment off a checkbox with no 태스크", () => {
    expect(md(tasks(task("끝난 일", { id: "t1", done: true }), task("그냥 줄")))).toBe(
      "- [x] 끝난 일 <!-- task:t1 -->\n\n- [ ] 그냥 줄",
    );
  });

  it("writes the parent's comment on the parent's line, above its nested list", () => {
    const lines = md(tasks(task("부모", { id: "parent" }, tasks(task("자식", { id: "child" })))))
      .split("\n")
      .filter((l) => l.trim() !== "");

    expect(lines).toEqual(["- [ ] 부모 <!-- task:parent -->", "  - [ ] 자식 <!-- task:child -->"]);
  });

  it("keeps formatting around the comment", () => {
    expect(md(tasks(task("<strong>굵은</strong> 일", { id: "fmt1", done: true })))).toBe(
      "- [x] **굵은** 일 <!-- task:fmt1 -->",
    );
  });
});

describe("노트 링크 (ADR-0011)", () => {
  it("writes the name, and the id of a linked 노트 right after it", () => {
    expect(md(`<p>어제 쓴 ${link("회의록", "k57abc")} 과 ${link("손으로")} 을 보자.</p>`)).toBe(
      "어제 쓴 [[회의록]]<!-- note:k57abc --> 과 [[손으로]] 을 보자.",
    );
  });

  it("keeps a link inside a later paragraph in that paragraph", () => {
    // The serializer once wrote the previous paragraph's blank line in front
    // of the link, splitting "뒤 문단의" from its link and gluing it onto the
    // paragraph before.
    expect(
      md(`<p>앞 문단의 ${link("가", "a1")}</p><p>뒤 문단의 ${link("나", "b2")} 와 ${link("다")}</p><p>끝 문단</p>`),
    ).toBe("앞 문단의 [[가]]<!-- note:a1 -->\n\n뒤 문단의 [[나]]<!-- note:b2 --> 와 [[다]]\n\n끝 문단");
  });

  it("writes the target's current title after a rename, without brackets", () => {
    const editor = new Editor({
      extensions: noteExtensions(),
      content: `<p>${link("옛 이름", "a1")} 와 ${link("그대로", "b2")}</p>`,
    });

    syncLinkNames(editor, new Map([["a1", "배열 [[0]] 정리"], ["b2", "그대로"]]));

    expect(toMarkdown(editor.getJSON()).trimEnd()).toBe(
      `[[${linkName("배열 [[0]] 정리")}]]<!-- note:a1 --> 와 [[그대로]]<!-- note:b2 -->`,
    );
    expect(linkName("배열 [[0]] 정리")).toBe("배열 0 정리");
  });
});

describe("이미지와 표", () => {
  it("keeps a table after an 이미지 on its own lines", () => {
    // A block-level image is written without closing its block, which glued
    // the next line onto it and turned a table into paragraph text.
    expect(md(IMAGE + TABLE)).toBe(
      [
        "![스크린샷](https://example.convex.cloud/storage/abc)",
        "",
        "| 항목 | 값 |",
        "| --- | --- |",
        "| 가 | 1 |",
      ].join("\n"),
    );
  });
});
