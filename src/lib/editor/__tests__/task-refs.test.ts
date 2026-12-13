/**
 * A 노트 stores its 태스크 checkboxes as references (ADR-0014), and a reader
 * without an editor — export (#13) — fills them in from the 태스크.
 */
import { describe, it, expect } from "vitest";
import { Editor, type JSONContent } from "@tiptap/core";
import { bodyKey, noteExtensions } from "../extensions";
import { toMarkdown } from "../markdown";
import { detailCodec } from "../task-detail";
import { fillTasks, withShownTasks, type TaskContent } from "../task-refs";
import type { DocNode } from "../../../../convex/noteDoc";
import { task, tasks } from "./html";

function open(content: string | JSONContent): Editor {
  return new Editor({ extensions: noteExtensions(), content });
}

/** The body a 노트 written as `html` is stored as, once its checkboxes have shown their 태스크. */
function stored(html: string): DocNode {
  return JSON.parse(bodyKey(open(html))) as DocNode;
}

function detailOf(html: string): string {
  const editor = open(html);
  return detailCodec(editor).write(editor.state.doc.content);
}

/** What a filled document reads as. */
function markdownOf(doc: DocNode): string {
  return toMarkdown(doc as JSONContent).trimEnd();
}

describe("stored 노트", () => {
  it("hold a checkbox with an id as only its id, and one without an id as written", () => {
    const doc = stored(
      tasks(task("장보기", { id: "a", done: true }, "<p>우유와 빵</p>"), task("아직 태스크가 아닌 줄")),
    );

    const json = JSON.stringify(doc);
    expect(json).not.toMatch(/장보기|우유와 빵|"checked":true/);
    expect(json).toContain("아직 태스크가 아닌 줄");
    expect(markdownOf(doc)).toBe("- [ ]  <!-- task:a -->\n\n- [ ] 아직 태스크가 아닌 줄");
  });
});

describe("fillTasks", () => {
  it("shows a 태스크 renamed elsewhere in a 노트 that was never opened since", () => {
    const note = stored("<h1>할 일</h1>" + tasks(task("장보기", { id: "a" })));
    const renamed = new Map<string, TaskContent>([["a", { title: "장보기 목록", done: true }]]);

    expect(markdownOf(fillTasks(note, renamed))).toBe("# 할 일\n\n- [x] 장보기 목록 <!-- task:a -->");
  });

  it("puts each 태스크's detail under it, its own checkboxes filled too", () => {
    const note = stored(tasks(task("", { id: "p" })));
    const known = new Map<string, TaskContent>([
      ["p", { title: "부모", done: false, detail: detailOf("<p>메모 <strong>굵게</strong></p>" + tasks(task("", { id: "c" }))) }],
      ["c", { title: "자식", done: true }],
    ]);

    expect(markdownOf(fillTasks(note, known))).toMatch(
      /^- \[ \] 부모 <!-- task:p -->\n\n\s+메모 \*\*굵게\*\*\n\n\s+- \[x\] 자식 <!-- task:c -->$/,
    );
  });

  it("leaves a reference to a 태스크 it does not have as an empty checkbox", () => {
    const note = stored(tasks(task("", { id: "gone" })));

    expect(markdownOf(fillTasks(note, new Map()))).toBe("- [ ]  <!-- task:gone -->");
  });

  it("does not open a 태스크 again inside its own detail", () => {
    const note = stored(tasks(task("", { id: "a" })));
    const known = new Map<string, TaskContent>([
      ["a", { title: "나", done: false, detail: detailOf(tasks(task("", { id: "a" }))) }],
    ]);

    expect(markdownOf(fillTasks(note, known))).toMatch(
      /^- \[ \] 나 <!-- task:a -->\n\n\s+- \[ \]\s+<!-- task:a -->$/,
    );
  });
});

describe("a stored detail", () => {
  it("reads as the blocks its JSON lists", () => {
    const editor = open("");
    const { read } = detailCodec(editor);
    const text = (blocks: ReturnType<typeof read>) => blocks.textBetween(0, blocks.size);

    expect(text(read('[{"type":"paragraph","content":[{"type":"text","text":"메모"}]}]'))).toBe("메모");
    expect(read("").size).toBe(0);
  });
});

describe("withShownTasks", () => {
  it("puts back the checkboxes an editor already shows, and leaves the rest as stored", () => {
    const editor = open(tasks(task("장보기", { id: "a", done: true }, "<p>우유</p>")));
    editor.commands.command(({ tr }) => {
      tr.setNodeMarkup(1, undefined, { ...tr.doc.nodeAt(1)!.attrs, filled: true });
      return true;
    });
    const incoming = stored("<p>새 줄</p>" + tasks(task("", { id: "a" }), task("", { id: "b" })));

    const taken = withShownTasks(incoming, editor.getJSON() as DocNode);

    expect(markdownOf(taken)).toMatch(
      /^새 줄\n\n- \[x\] 장보기 <!-- task:a -->\n\n\s+우유\n\n- \[ \]\s+<!-- task:b -->$/,
    );
  });
});
