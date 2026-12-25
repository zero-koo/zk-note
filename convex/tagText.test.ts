import { describe, expect, it } from "vitest";
import type { DocNode } from "./noteDoc.ts";
import { docTags, isTag, retagged, tagBeingTyped, tagsIn, withAbove } from "./tagText.ts";

const text = (value: string, ...marks: string[]): DocNode => ({
  type: "text",
  text: value,
  ...(marks.length > 0 ? { marks: marks.map((type) => ({ type })) } : {}),
});
const p = (...content: DocNode[]): DocNode => ({ type: "paragraph", content });
const doc = (...content: DocNode[]): DocNode => ({ type: "doc", content });
const names = (line: string) => tagsIn(line).map(({ tag }) => tag);

describe("a 태그 in a text", () => {
  it.each([
    ["#여행", ["여행"]],
    ["다음 주 #여행/제주 준비", ["여행/제주"]],
    ["#여행 #목록", ["여행", "목록"]],
    ["(#여행) “#목록”", ["여행", "목록"]],
    ["#여행, #목록.", ["여행", "목록"]],
    ["#할_일-1", ["할_일-1"]],
    ["#2026년", ["2026년"]],
    ["#여행/2026", ["여행/2026"]],
    ["#여행/", ["여행"]],
    ["#여행//제주", ["여행"]],
    ["#Work #work", ["Work", "work"]],
  ])("is in %s", (line, tags) => {
    expect(names(line)).toEqual(tags);
  });

  it.each([
    ["a heading being typed", "# 제목"],
    ["a number", "#12"],
    ["a 태스크's 번호", "zk-note#12"],
    ["a # inside a word", "a#여행"],
    ["an address", "https://example.com/#여행"],
    ["a doubled #", "##여행"],
    ["a color of three", "#fff"],
    ["a color of six", "#1a2B3c"],
    ["a color with alpha", "#1a2b3c80"],
    ["a # alone", "#"],
    ["a name that starts with /", "#/여행"],
    ["one too long", `#${"가".repeat(101)}`],
  ])("is not %s", (_, line) => {
    expect(names(line)).toEqual([]);
  });

  it("takes letters that only look like a color", () => {
    expect(names("#cafe #fff/a #하f")).toEqual(["cafe", "fff/a", "하f"]);
  });

  it("is the same 태그 when its letters come decomposed, and stands where it was written", () => {
    const written = "여행".normalize("NFD");
    expect(tagsIn(`가 #${written} 나`)).toEqual([{ tag: "여행", from: 2, to: 3 + written.length }]);
  });

  it("is told while it is typed", () => {
    expect(tagBeingTyped("가자 #여행/제")).toEqual({ query: "여행/제", from: 3 });
    expect(tagBeingTyped("#여행 ")).toBeNull();
    expect(tagBeingTyped("# ")).toBeNull();
    expect(tagBeingTyped("a#여")).toBeNull();
  });

  it("is a whole name", () => {
    expect(["여행", "여행/제주"].every(isTag)).toBe(true);
    expect(["", "여 행", "#여행", "여행/", "/여행", "12", "fff", "여행!"].some(isTag)).toBe(false);
  });

  it("counts for what it is under", () => {
    expect([...withAbove(["여행/제주/숙소", "여행"])]).toEqual(["여행", "여행/제주", "여행/제주/숙소"]);
  });
});

describe("the 태그 of a body", () => {
  it("come from paragraphs, headings, lists and tables, once each, in order", () => {
    const cell: DocNode = { type: "tableCell", content: [p(text("#표"))] };
    const body = doc(
      { type: "heading", attrs: { level: 1 }, content: [text("제목 #하나")] },
      { type: "bulletList", content: [{ type: "listItem", content: [p(text("#둘 #하나"))] }] },
      { type: "table", content: [{ type: "tableRow", content: [cell] }] },
    );
    expect(docTags(body)).toEqual(["하나", "둘", "표"]);
  });

  it("come from a plain checkbox", () => {
    const item: DocNode = { type: "listItem", attrs: { check: false }, content: [p(text("짐 #여행"))] };
    expect(docTags(doc({ type: "bulletList", content: [item] }))).toEqual(["여행"]);
  });

  it("do not come from code, links, 노트 links or a 태스크's checkbox", () => {
    const body = doc(
      { type: "codeBlock", content: [text("#코드")] },
      p(text("#인라인", "code"), text(" "), text("#링크", "link")),
      p({ type: "wikiLink", attrs: { target: "#노트", noteId: null } }),
      { type: "taskList", content: [{ type: "taskItem", content: [p(text("#태스크"))] }] },
    );
    expect(docTags(body)).toEqual([]);
  });

  it("may be part bold, but do not run into code or a link", () => {
    expect(docTags(doc(p(text("#여"), text("행", "bold"))))).toEqual(["여행"]);
    expect(docTags(doc(p(text("코드", "code"), text("#여행"))))).toEqual([]);
    expect(docTags(doc(p(text("#여행"), text("코드", "code"))))).toEqual(["여행"]);
  });

  it("may start a line after a break", () => {
    expect(docTags(doc(p(text("가"), { type: "hardBreak" }, text("#여행"))))).toEqual(["여행"]);
  });
});

describe("renaming a 태그 in a body", () => {
  const renamed = (body: DocNode, to: string | null, from = "여행") => retagged(body, { from, to });

  it("changes it and those under it, and no other", () => {
    expect(renamed(doc(p(text("#여행 #여행/제주 #여행기 여행"))), "휴가")).toEqual(
      doc(p(text("#휴가 #휴가/제주 #여행기 여행"))),
    );
  });

  it("changes one under another alone", () => {
    expect(renamed(doc(p(text("#여행 #여행/제주/숙소"))), "섬", "여행/제주")).toEqual(doc(p(text("#여행 #섬/숙소"))));
  });

  it("takes only the # when it is deleted", () => {
    expect(renamed(doc(p(text("가자 #여행/제주 로"))), null)).toEqual(doc(p(text("가자 여행/제주 로"))));
  });

  it("keeps the marks around it, and writes one in pieces anew in its first", () => {
    const body = doc(p(text("가 "), text("#여", "bold"), text("행/제주 나")));
    expect(renamed(body, "휴가")).toEqual(doc(p(text("가 "), text("#휴가", "bold"), text("/제주 나"))));
    expect(renamed(body, null)).toEqual(doc(p(text("가 "), text("여", "bold"), text("행/제주 나"))));
  });

  it("leaves no empty text behind", () => {
    const body = doc(p(text("#여"), text("행", "bold")));
    expect(renamed(body, "휴가")).toEqual(doc(p(text("#휴가"))));
    expect(renamed(doc(p(text("#"), text("여행", "bold"))), null)).toEqual(doc(p(text("여행", "bold"))));
  });

  it("finds one written decomposed", () => {
    expect(renamed(doc(p(text(`#${"여행".normalize("NFD")}/제주`))), "휴가")).toEqual(doc(p(text("#휴가/제주"))));
  });

  it("gives the very same body back when it is not there, code and 태스크 included", () => {
    const body = doc(
      p(text("여행 #여행기")),
      { type: "codeBlock", content: [text("#여행")] },
      { type: "taskItem", content: [p(text("#여행"))] },
    );
    expect(renamed(body, "휴가")).toBe(body);
  });
});
