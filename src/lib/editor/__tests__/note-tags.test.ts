/** What the editor paints as a 태그, against what the server indexes, on the real extension set. */

import type { Editor } from "@tiptap/core";
import { describe, expect, it, vi } from "vitest";
import { docTags } from "../../../../convex/tagText.ts";
import { adoptDoc } from "../adopt-doc.ts";
import { noteExtensions } from "../extensions.ts";
import { toMarkdown } from "../markdown.ts";
import { NoteTags } from "../note-tags.ts";
import { openEditor } from "./editor.ts";
import { link, task, tasks } from "./html.ts";

const open = (content: string, asked: string[] = []): Editor =>
  openEditor({
    extensions: [
      ...noteExtensions(),
      NoteTags.configure({
        picker: {
          items: (_, query) => {
            asked.push(query);
            return ["여행/제주"];
          },
          render: () => ({}),
        },
      }),
    ],
    content,
  });
const painted = (editor: Editor) => [...editor.view.dom.querySelectorAll(".tag")].map((el) => el.textContent);

describe("the paint", () => {
  it("is on what the server indexes, and only there", () => {
    const editor = open(
      [
        "<h1>제목 #회의</h1>",
        "<p>#여행/제주 가자 <strong>#굵게</strong></p>",
        "<p>#12 #fff a#b <code>#코드</code> <a href='https://a.b/#c'>#링크</a></p>",
        `<p>${link("노트 #이름", "n1")}</p>`,
        "<pre><code>#블록</code></pre>",
        tasks(task("장보기 #태스크", { id: "t1" })),
        "<ul><li><p>#목록</p></li></ul>",
      ].join(""),
    );
    expect(painted(editor)).toEqual(["#회의", "#여행/제주", "#굵게", "#목록"]);
    expect(docTags(editor.getJSON() as never).map((tag) => `#${tag}`)).toEqual(painted(editor));
  });

  it("follows what is written, and leaves no trace in the document", () => {
    const editor = open("<p>#여행</p>");
    editor.commands.insertContentAt(4, "지");
    expect(painted(editor)).toEqual(["#여행지"]);
    expect(editor.getJSON().content).toEqual([{ type: "paragraph", content: [{ type: "text", text: "#여행지" }] }]);
    editor.commands.insertContentAt(2, " ");
    expect(painted(editor)).toEqual([]);
  });
});

describe("the list of 태그 to finish one from", () => {
  it("opens for what is typed, and not in code, in a 태스크's title or inside a 태그", async () => {
    const asked: string[] = [];
    const typeAfter = async (html: string, after: string, text: string) => {
      const editor = open(html, asked);
      let at = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text!.includes(after)) {
          at = pos + node.text!.indexOf(after) + after.length;
        }
      });
      asked.length = 0;
      editor.commands.setTextSelection(at);
      expect(asked).toEqual([]);
      editor.view.dispatch(editor.state.tr.insertText(text));
      await Promise.resolve();
      return [...asked];
    };
    expect(await typeAfter("<p>가자 #여</p>", "#여", "행")).toEqual(["여행"]);
    expect(await typeAfter("<p>#여제주</p>", "#여", "행")).toEqual([]);
    expect(await typeAfter("<pre><code>#여</code></pre>", "#여", "행")).toEqual([]);
    expect(await typeAfter(tasks(task("#여", { id: "t1" })), "#여", "행")).toEqual([]);
  });

  it.each([
    ["<p>#여</p>", "#여행/제주 |"],
    ["<p>#여 가자</p>", "#여행/제주 |가자"],
    ["<p>(#여)</p>", "(#여행/제주|)"],
  ])("finishes the 태그 in %s with the cursor past it", async (html, expected) => {
    let choose: ((tag: string) => void) | undefined;
    const editor = openEditor({
      extensions: [
        ...noteExtensions(),
        NoteTags.configure({
          picker: {
            items: () => ["여행/제주"],
            render: () => ({
              onStart: ({ command }) => {
                choose = command;
              },
            }),
          },
        }),
      ],
      content: html,
    });
    const at = editor.state.doc.textContent.indexOf("여") + 1;
    editor.commands.setTextSelection(at + 1);
    editor.view.dispatch(editor.state.tr.insertText("행"));
    await vi.waitFor(() => expect(choose).toBeDefined());
    choose!("여행/제주");
    const { textContent } = editor.state.doc;
    const { parentOffset } = editor.state.selection.$from;
    expect(`${textContent.slice(0, parentOffset)}|${textContent.slice(parentOffset)}`).toBe(expected);
  });

  it("stays closed when another device's edit comes in", async () => {
    const asked: string[] = [];
    const editor = open("<p>#여</p>", asked);
    editor.commands.setTextSelection(3);
    adoptDoc(editor, { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "#여행" }] }] });
    await Promise.resolve();
    expect(asked).toEqual([]);
  });
});

describe("markdown", () => {
  it.each(["#여행 가자", "#할_일 과 #a-b/c", "앞 #여행/제주"])("writes %s so that it reads back as the same 태그", (text) => {
    const markdown = toMarkdown({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
    expect(markdown.trimEnd()).toBe(text);
  });

  it("still escapes an underscore that would make text italic", () => {
    const markdown = toMarkdown({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "_밑줄_ 친 글" }] }],
    });
    expect(markdown.trimEnd()).toBe("\\_밑줄\\_ 친 글");
  });
});
