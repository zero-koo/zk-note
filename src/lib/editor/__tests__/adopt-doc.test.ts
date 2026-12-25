import { Editor } from "@tiptap/core";
import { afterAll, describe, expect, it } from "vitest";
import { adoptDoc } from "../adopt-doc.ts";
import { noteExtensions } from "../extensions.ts";

const BODIES = {
  empty: "<p></p>",
  one: "<p>첫 줄</p>",
  two: "<p>첫 줄</p><p>둘째 줄</p>",
  repeated: "<p>같은 줄</p><p>같은 줄</p><p>같은 줄</p>",
  split: "<p>첫</p><p> 줄</p><p>둘째 줄</p>",
  bold: "<p><strong>첫 줄</strong></p><p>둘째 줄</p>",
  heading: "<h1>첫 줄</h1><p>둘째 줄</p>",
  list: "<ul><li><p>첫 줄</p><ul><li><p>안쪽</p></li></ul></li><li><p>둘째 줄</p></li></ul>",
  tasks:
    '<ul data-type="taskList"><li data-type="taskItem" data-checked="false" data-task-id="t1"><p>장보기</p><p>상세</p></li></ul><p>둘째 줄</p>',
  ticked:
    '<ul data-type="taskList"><li data-type="taskItem" data-checked="true" data-task-id="t1"><p>장보기</p></li></ul><p>둘째 줄</p>',
  table: "<table><tr><th><p>항목</p></th></tr><tr><td><p>첫 줄</p></td></tr></table>",
  code: "<pre><code>첫 줄\n둘째 줄</code></pre>",
};

const editor = new Editor({ extensions: noteExtensions(), content: "" });
const target = new Editor({ extensions: noteExtensions(), content: "" });
afterAll(() => {
  editor.destroy();
  target.destroy();
});

function jsonOf(html: string) {
  target.commands.setContent(html);
  return target.getJSON();
}

describe("adoptDoc", () => {
  const names = Object.keys(BODIES) as Array<keyof typeof BODIES>;
  for (const from of names) {
    for (const to of names) {
      it(`turns "${from}" into "${to}"`, () => {
        editor.commands.setContent(BODIES[from]);
        const wanted = jsonOf(BODIES[to]);

        adoptDoc(editor, wanted);

        expect(editor.getJSON()).toEqual(wanted);
      });
    }
  }

  it("leaves the history alone, so undo does not bring the old body back", () => {
    const opened = new Editor({ extensions: noteExtensions(), content: BODIES.one });
    adoptDoc(opened, jsonOf(BODIES.two));

    opened.commands.undo();

    expect(opened.getJSON()).toEqual(jsonOf(BODIES.two));
    opened.destroy();
  });
});
