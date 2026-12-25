/**
 * A code block colored by its language (#11), through the real 노트
 * extension set. A language the app does not ship, or none, is plain text.
 */

import { Editor, type JSONContent } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";
import { noteExtensions, storedDoc } from "../extensions.ts";
import { toMarkdown } from "../markdown.ts";

const SOURCE = 'const greeting = "hi";';

function codeDoc(language: string | null, text = SOURCE): JSONContent {
  return {
    type: "doc",
    content: [{ type: "codeBlock", attrs: { language }, content: [{ type: "text", text }] }],
  };
}

const editors: Editor[] = [];

function mount(content: JSONContent): Editor {
  const editor = new Editor({ element: document.createElement("div"), extensions: noteExtensions(), content });
  editors.push(editor);
  return editor;
}

afterEach(() => {
  for (const editor of editors.splice(0)) {
    editor.destroy();
  }
});

function classesIn(editor: Editor): string[] {
  return [...editor.view.dom.querySelectorAll("pre [class]")].flatMap((el) => [...el.classList]);
}

describe("코드 블록 하이라이트", () => {
  it.each(["typescript", "ts"])("colors keywords and strings of a block in %s", (language) => {
    const editor = mount(codeDoc(language));

    const classes = classesIn(editor);
    expect(classes).toContain("hljs-keyword");
    expect(classes).toContain("hljs-string");
    expect(editor.view.dom.querySelector("pre")?.textContent).toBe(SOURCE);
  });

  it("colors a block in shell as bash", () => {
    const editor = mount(codeDoc("shell", 'echo "hi"'));

    expect(classesIn(editor)).toEqual(expect.arrayContaining(["hljs-built_in", "hljs-string"]));
  });

  it.each([
    ["a language the app does not ship", "brainfuck"],
    ["no language", null],
  ])("leaves %s as plain text", (_, language) => {
    const editor = mount(codeDoc(language));

    expect(classesIn(editor).filter((c) => c.startsWith("hljs-"))).toEqual([]);
    expect(editor.view.dom.querySelector("pre")?.textContent).toBe(SOURCE);
  });

  it("recolors when the block's language is set after it was typed plain", () => {
    const editor = mount(codeDoc(null));

    editor.commands.updateAttributes("codeBlock", { language: "ts" });

    expect(classesIn(editor)).toContain("hljs-keyword");
  });
});

describe("코드 블록 언어 저장", () => {
  it.each([["ts"], [null]])("puts the language %s on the block for its corner", (language) => {
    expect(mount(codeDoc(language)).view.dom.querySelector("pre")?.getAttribute("data-language")).toBe(language);
  });

  it("keeps the language when the 노트 is saved and opened again", () => {
    const editor = mount(codeDoc("ts"));

    const reopened = mount(JSON.parse(storedDoc(editor)) as JSONContent);

    expect(storedDoc(reopened)).toBe(storedDoc(editor));
    expect(reopened.state.doc.firstChild?.attrs.language).toBe("ts");
    expect(classesIn(reopened)).toContain("hljs-keyword");
  });

  it("writes the language on the markdown fence", () => {
    expect(toMarkdown(codeDoc("ts")).trimEnd()).toBe(`\`\`\`ts\n${SOURCE}\n\`\`\``);
  });
});
