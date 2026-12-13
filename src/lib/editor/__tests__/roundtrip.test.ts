/**
 * Locks ADR-0003's evidence onto the real editor path.
 *
 * The decision that a 노트's body is a markdown string rests on 16 cases that
 * were measured once and written into a table in the ADR. These run the same
 * cases through `noteExtensions()` — the set the editor screen uses — so a
 * TipTap or tiptap-markdown bump, or a missing registration, fails here
 * instead of quietly eating 노트 content. The expected counts are taken from
 * the ADR's table, not recomputed, so this suite can disagree with the code.
 */
import { describe, it, expect } from "vitest";
import { CASES } from "./roundtrip-cases";
import { load, roundTrip, verdict, type Verdict } from "./roundtrip";
import { getMarkdown } from "../extensions";
import { linkName, linkedNoteIds, syncLinkNames } from "../wiki-link";

/** ADR-0003 §"근거 1 — 왕복은 성립한다 (실측)". */
const ADR_0003_TABLE: Record<Verdict, number> = {
  보존: 14,
  서식변형: 2,
  손실: 0,
};

function caseNamed(name: string) {
  const c = CASES.find((x) => x.name === name);
  if (!c) throw new Error(`no case named ${name}`);
  return c;
}

/** Every node of `type` in a ProseMirror JSON doc, depth first. */
function nodesOfType(doc: unknown, type: string): Array<{ attrs?: Record<string, unknown> }> {
  const found: Array<{ attrs?: Record<string, unknown> }> = [];
  const walk = (n: { type?: string; content?: unknown[]; attrs?: Record<string, unknown> }) => {
    if (n.type === type) found.push(n);
    for (const c of n.content ?? []) walk(c as typeof n);
  };
  walk(doc as never);
  return found;
}

describe("마크다운 왕복 — ADR-0003 회귀", () => {
  it("covers all 16 measured cases", () => {
    expect(CASES).toHaveLength(16);
  });

  it.each(CASES.map((c) => [c.name, c.markdown, c.why] as const))(
    "does not lose content: %s",
    (_name, markdown, why) => {
      const result = roundTrip(markdown);

      expect(result.error, why).toBeNull();
      expect(verdict(result), why).not.toBe("손실");
    },
  );

  it("matches ADR-0003's measured verdict counts exactly", () => {
    const counts: Record<Verdict, number> = { 보존: 0, 서식변형: 0, 손실: 0 };
    for (const c of CASES) counts[verdict(roundTrip(c.markdown))] += 1;

    // 보존 drifting to 서식변형 is a reformat, not a loss — but the ADR's table
    // would no longer describe reality and should be updated deliberately.
    expect(counts).toEqual(ADR_0003_TABLE);
  });
});

describe("태스크 id 주석", () => {
  it("parses the id onto the 태스크 and writes it back on the same line", () => {
    const result = roundTrip("- [ ] 장보기 <!-- task:abc123 -->");

    const [task] = nodesOfType(result.doc, "taskItem");
    expect(task.attrs).toMatchObject({ taskId: "abc123", checked: false });
    expect(result.output.trimEnd()).toBe("- [ ] 장보기 <!-- task:abc123 -->");
  });

  it("keeps each id on its own 태스크 when there are several", () => {
    const result = roundTrip(caseNamed("태스크 여러 개").markdown);

    const ids = nodesOfType(result.doc, "taskItem").map((t) => t.attrs?.taskId);
    expect(ids).toEqual(["t1", "t2", "t3"]);
  });

  it("gives a nested 태스크's id to the nested 태스크, not its parent", () => {
    const result = roundTrip(
      [
        "- [ ] 부모 <!-- task:parent -->",
        "  - [ ] 자식 <!-- task:child -->",
        "  - [x] 자식2",
      ].join("\n"),
    );

    const tasks = nodesOfType(result.doc, "taskItem").map((t) => [
      t.attrs?.taskId,
      t.attrs?.checked,
    ]);
    expect(tasks).toEqual([
      ["parent", false],
      ["child", false],
      [null, true],
    ]);
    expect(verdict(result)).not.toBe("손실");
  });

  it("does not hand a child's id to a parent that has none", () => {
    const result = roundTrip(
      ["- [ ] 부모", "  - [ ] 자식 <!-- task:child -->"].join("\n"),
    );

    const ids = nodesOfType(result.doc, "taskItem").map((t) => t.attrs?.taskId);
    expect(ids).toEqual([null, "child"]);
  });

  it("writes the parent's comment on the parent's line, above its nested list", () => {
    const result = roundTrip(
      ["- [ ] 부모 <!-- task:parent -->", "  - [ ] 자식 <!-- task:child -->"].join("\n"),
    );

    const lines = result.output.split("\n").filter((l) => l.trim() !== "");
    expect(lines[0]).toBe("- [ ] 부모 <!-- task:parent -->");
    expect(lines[1]).toBe("  - [ ] 자식 <!-- task:child -->");
  });

  it("keeps a 태스크 with formatting intact around the comment", () => {
    const result = roundTrip("- [x] **굵은** 일 <!-- task:fmt1 -->");

    expect(result.output.trimEnd()).toBe("- [x] **굵은** 일 <!-- task:fmt1 -->");
    expect(verdict(result)).toBe("보존");
  });

  it("does not mistake a comment inside a code block for a 태스크", () => {
    const result = roundTrip(caseNamed("코드블록 안의 태스크 주석").markdown);

    expect(nodesOfType(result.doc, "taskItem")).toHaveLength(0);
    expect(nodesOfType(result.doc, "codeBlock")).toHaveLength(1);
    expect(result.output).toContain("- [ ] 예시 <!-- task:notreal -->");
  });

  it("ignores an HTML comment that is not a 태스크 id", () => {
    const result = roundTrip("- [ ] 일 <!-- 메모 -->");

    const [task] = nodesOfType(result.doc, "taskItem");
    expect(task.attrs?.taskId).toBeNull();
  });
});

describe("위키링크", () => {
  it.each(["위키링크 (한글)", "위키링크 (공백·특수문자)", "위키링크 여러 개 한 줄"])(
    "parses to wikiLink nodes and back: %s",
    (name) => {
      const c = caseNamed(name);
      const result = roundTrip(c.markdown);

      const expected = [...c.markdown.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => m[1]);
      const targets = nodesOfType(result.doc, "wikiLink").map((n) => n.attrs?.target);
      expect(targets).toEqual(expected);
      expect(result.output.trimEnd()).toBe(c.markdown);
    },
  );

  it("does not mistake double brackets in inline code for a link", () => {
    const result = roundTrip(caseNamed("링크 아닌 대괄호").markdown);

    expect(nodesOfType(result.doc, "wikiLink")).toHaveLength(0);
    expect(verdict(result)).toBe("보존");
  });
});

describe("노트 링크 — 이름 + 숨은 노트 id (ADR-0011)", () => {
  const links = (doc: unknown) =>
    nodesOfType(doc, "wikiLink").map((n) => [n.attrs?.target, n.attrs?.noteId]);

  it("reads the id comment onto the link and writes it back byte for byte", () => {
    const markdown = "어제 쓴 [[회의록]]<!-- note:k57abc --> 을 보자.";
    const result = roundTrip(markdown);

    expect(links(result.doc)).toEqual([["회의록", "k57abc"]]);
    expect(result.output.trimEnd()).toBe(markdown);
  });

  it("keeps a link inside a later paragraph in that paragraph", () => {
    // The serializer once wrote the previous paragraph's blank line in front
    // of the link, splitting "뒤 문단의" from its link and gluing it onto the
    // paragraph before.
    const markdown = [
      "앞 문단의 [[가]]<!-- note:a1 -->",
      "",
      "뒤 문단의 [[나]]<!-- note:b2 --> 와 [[다]]",
      "",
      "끝 문단",
    ].join("\n");
    const result = roundTrip(markdown);

    expect(result.output.trimEnd()).toBe(markdown);
    expect(verdict(result)).toBe("보존");
  });

  it("still reads a link without an id, as one not tied to a 노트", () => {
    const result = roundTrip("[[회의록]] 참고.");

    expect(links(result.doc)).toEqual([["회의록", null]]);
    expect(result.output.trimEnd()).toBe("[[회의록]] 참고.");
  });

  it("keeps two links with the same name pointing at their own 노트", () => {
    const markdown = "[[회의록]]<!-- note:a1 --> 과 [[회의록]]<!-- note:b2 -->";
    const result = roundTrip(markdown);

    expect(links(result.doc)).toEqual([
      ["회의록", "a1"],
      ["회의록", "b2"],
    ]);
    expect(result.output.trimEnd()).toBe(markdown);
  });

  it("writes the target's current title after a rename, keeping the id", () => {
    const editor = load("[[옛 이름]]<!-- note:a1 --> 와 [[그대로]]<!-- note:b2 -->");

    const changed = syncLinkNames(editor, new Map([["a1", "새 이름"], ["b2", "그대로"]]));

    expect(changed).toBe(true);
    expect(getMarkdown(editor).trimEnd()).toBe(
      "[[새 이름]]<!-- note:a1 --> 와 [[그대로]]<!-- note:b2 -->",
    );
  });

  it("keeps the last name of a deleted target, and of one not looked up yet", () => {
    const markdown = "[[지워짐]]<!-- note:gone --> [[모름]]<!-- note:unknown --> [[손으로]]";
    const editor = load(markdown);

    const changed = syncLinkNames(editor, new Map([["gone", null]]));

    expect(changed).toBe(false);
    expect(getMarkdown(editor).trimEnd()).toBe(markdown);
  });

  it("drops brackets from a title so the renamed link still parses as one", () => {
    const editor = load("[[이름]]<!-- note:a1 -->");
    syncLinkNames(editor, new Map([["a1", "배열 [[0]] 정리"]]));

    const result = roundTrip(getMarkdown(editor));

    expect(links(result.doc)).toEqual([[linkName("배열 [[0]] 정리"), "a1"]]);
    expect(verdict(result)).toBe("보존");
  });

  it("lists each linked 노트 once", () => {
    const editor = load("[[가]]<!-- note:a1 --> [[가]]<!-- note:a1 --> [[나]]<!-- note:b2 --> [[다]]");

    expect(linkedNoteIds(editor.state.doc)).toEqual(["a1", "b2"]);
  });

  it("does not read a link out of a code block or inline code", () => {
    const markdown = [
      "```md",
      "[[회의록]]<!-- note:notreal -->",
      "```",
      "",
      "`[[회의록]]<!-- note:alsonot -->`",
    ].join("\n");
    const result = roundTrip(markdown);

    expect(nodesOfType(result.doc, "wikiLink")).toHaveLength(0);
    expect(result.output).toContain("[[회의록]]<!-- note:notreal -->");
    expect(result.output).toContain("`[[회의록]]<!-- note:alsonot -->`");
    expect(verdict(result)).not.toBe("손실");
  });

  it("gives an id comment only to the link right before it", () => {
    const result = roundTrip("[[가]] 사이 <!-- note:stray --> [[나]]<!-- note:b2 -->");

    expect(links(result.doc)).toEqual([
      ["가", null],
      ["나", "b2"],
    ]);
  });
});

describe("이미지와 표 — StarterKit 만으로는 조용히 사라진다", () => {
  it("keeps an 이미지 as an image node with its URL", () => {
    const result = roundTrip(caseNamed("이미지").markdown);

    const [image] = nodesOfType(result.doc, "image");
    expect(image.attrs?.src).toBe("https://example.convex.cloud/storage/abc");
    expect(result.output).toContain("https://example.convex.cloud/storage/abc");
  });

  it("keeps a block after an 이미지 on its own line", () => {
    // A block-level image is written without closing its block, which glued
    // the next line onto it and turned a table into paragraph text.
    const markdown = [
      "![스크린샷](https://example.convex.cloud/storage/abc)",
      "",
      "| 항목 | 값 |",
      "| --- | --- |",
      "| 가 | 1 |",
    ].join("\n");
    const result = roundTrip(markdown);

    expect(nodesOfType(result.doc, "image")).toHaveLength(1);
    expect(nodesOfType(result.doc, "table")).toHaveLength(1);
    expect(result.output.trimEnd()).toBe(markdown);
  });

  it("keeps a 표 as a table with every cell", () => {
    const result = roundTrip(caseNamed("표").markdown);

    expect(nodesOfType(result.doc, "table")).toHaveLength(1);
    expect(nodesOfType(result.doc, "tableCell").length + nodesOfType(result.doc, "tableHeader").length).toBe(4);
    for (const cell of ["항목", "값", "가", "1"]) {
      expect(result.output).toContain(cell);
    }
  });
});
