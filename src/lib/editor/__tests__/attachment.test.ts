/**
 * 첨부 blocks on the real extension set: a file goes in once its upload
 * lands, and a stored body holds the 첨부's id and nothing that goes stale.
 */

import type { Editor } from "@tiptap/core";
import { describe, expect, it, vi } from "vitest";
import type { DocNode } from "../../../../convex/noteDoc.ts";
import type { AttachingFile } from "../../attaching.ts";
import {
  type LeftFile,
  type Place,
  placeAfter,
  placeIn,
  placeOf,
  positionOf,
  withAttachmentAt,
} from "../attachment-place.ts";
import { noteExtensions, storedDoc } from "../extensions.ts";
import { openEditor } from "./editor.ts";

/** An upload the test settles by hand. */
function pendingUpload() {
  let settle!: { resolve: (id: string) => void; reject: (error: Error) => void };
  const end = vi.fn();
  const upload = vi.fn((picked: File): AttachingFile => {
    const id = new Promise<string>((resolve, reject) => {
      settle = { resolve, reject };
    });
    return { file: picked, id, end };
  });
  return { upload, settle: () => settle, end };
}

function editorWith(content: string, upload: (file: File) => AttachingFile) {
  const onUploadError = vi.fn();
  const left: LeftFile[] = [];
  const editor = openEditor({
    element: document.createElement("div"),
    extensions: noteExtensions({ attachments: { upload, onUploadError, onLeft: (one) => left.push(one) } }),
    content,
  });
  return { editor, onUploadError, left };
}

const file = (name = "스크린샷.png") => new File(["png"], name, { type: "image/png" });
const blocks = (editor: Editor) => (editor.getJSON() as DocNode).content ?? [];
const uploading = (editor: Editor) => editor.view.dom.querySelector(".attachment-uploading")?.textContent;
const landed = () => new Promise((r) => setTimeout(r, 0));

describe("uploading a file into a 노트", () => {
  it("shows the upload where it goes, then puts the 첨부 there in place of the empty line", async () => {
    const { upload, settle } = pendingUpload();
    const { editor } = editorWith("<p>위</p><p></p><p>아래</p>", upload);
    editor.commands.setTextSelection(4);

    editor.commands.uploadFiles([file()]);
    expect(uploading(editor)).toBe("스크린샷.png 올리는 중…");
    expect(blocks(editor).map((b) => b.type)).toEqual(["paragraph", "paragraph", "paragraph"]);

    settle().resolve("att1");
    await landed();

    expect(uploading(editor)).toBeUndefined();
    expect(blocks(editor)).toEqual([
      { type: "paragraph", content: [{ type: "text", text: "위" }] },
      { type: "attachment", attrs: { attachmentId: "att1" } },
      { type: "paragraph", content: [{ type: "text", text: "아래" }] },
    ]);
  });

  it("splits the line it lands in the middle of", async () => {
    const { upload, settle } = pendingUpload();
    const { editor } = editorWith("<p>앞뒤</p>", upload);
    editor.commands.setTextSelection(2);

    editor.commands.uploadFiles([file()]);
    settle().resolve("att1");
    await landed();

    expect(blocks(editor).map((b) => b.type)).toEqual(["paragraph", "attachment", "paragraph"]);
    expect(editor.getText({ blockSeparator: "|" })).toBe("앞||뒤");
  });

  it("follows the text it was put next to while the upload runs", async () => {
    const { upload, settle } = pendingUpload();
    const { editor } = editorWith("<p>끝</p>", upload);
    editor.commands.setTextSelection(2);

    editor.commands.uploadFiles([file()]);
    editor.commands.insertContentAt(1, "<p>새 줄</p>");
    settle().resolve("att1");
    await landed();

    // The empty line after it is the one a 노트 always keeps after a last block.
    expect(blocks(editor).map((b) => b.type)).toEqual(["paragraph", "paragraph", "attachment", "paragraph"]);
    expect(editor.getText({ blockSeparator: "|" })).toBe("새 줄|끝||");
  });

  it("drops the placeholder and reports the file when the upload fails", async () => {
    const { upload, settle } = pendingUpload();
    const { editor, onUploadError } = editorWith("<p>본문</p>", upload);
    const failing = file("큰파일.zip");

    editor.commands.uploadFiles([failing]);
    settle().reject(new Error("offline"));
    await landed();

    expect(uploading(editor)).toBeUndefined();
    expect(blocks(editor).map((b) => b.type)).toEqual(["paragraph"]);
    expect(onUploadError).toHaveBeenCalledWith(expect.objectContaining({ file: failing }), new Error("offline"));
  });

  it("leaves the uploaded 첨부 out when the text it was going next to is gone", async () => {
    const { upload, settle } = pendingUpload();
    const { editor } = editorWith("<p>지울 줄</p><p>남는 줄</p>", upload);
    editor.commands.setTextSelection(3);

    editor.commands.uploadFiles([file()]);
    editor.commands.deleteRange({ from: 0, to: 7 });
    settle().resolve("att1");
    await landed();

    expect(blocks(editor).some((b) => b.type === "attachment")).toBe(false);
    expect(uploading(editor)).toBeUndefined();
  });

  it.each(["resolved", "failed"])("is left to others when the editor closes first, and then %s", async (how) => {
    const { upload, settle, end } = pendingUpload();
    const { editor, onUploadError, left } = editorWith("<p>본문</p>", upload);

    editor.commands.uploadFiles([file()]);
    editor.destroy();
    if (how === "resolved") {
      settle().resolve("att1");
    } else {
      settle().reject(new Error("offline"));
    }
    await landed();

    expect(left).toMatchObject([{ place: { index: 0, isEmptyLine: false } }]);
    expect(left[0].attaching).toBe(upload.mock.results[0].value);
    expect(onUploadError).not.toHaveBeenCalled();
    expect(end).not.toHaveBeenCalled();
  });

  it("goes on in the next editor to open the 노트", async () => {
    const { upload, settle, end } = pendingUpload();
    const first = editorWith("<p>위</p><p></p><p>아래</p>", upload);
    first.editor.commands.setTextSelection(4);
    first.editor.commands.uploadFiles([file()]);
    first.editor.destroy();

    const { editor } = editorWith("<p>위</p><p></p><p>아래</p>", upload);
    editor.commands.takeLeftFiles(first.left);
    expect(uploading(editor)).toBe("스크린샷.png 올리는 중…");
    settle().resolve("att1");
    await landed();
    expect(blocks(editor).map((b) => b.type)).toEqual(["paragraph", "attachment", "paragraph"]);
    expect(end).toHaveBeenCalledOnce();
  });

  it("is over, and left to nobody, when the text it was going next to was deleted before the editor closed", async () => {
    const { upload, settle, end } = pendingUpload();
    const { editor, left } = editorWith("<p>지울 줄</p><p>남는 줄</p>", upload);
    editor.commands.setTextSelection(3);
    editor.commands.uploadFiles([file()]);
    editor.commands.deleteRange({ from: 0, to: 7 });
    editor.destroy();
    settle().resolve("att1");
    await landed();
    expect(left).toEqual([]);
    expect(end).toHaveBeenCalledOnce();
  });

  it("does nothing where nothing can be attached", () => {
    const editor = openEditor({ extensions: noteExtensions(), content: "<p>본문</p>" });
    expect(editor.commands.uploadFiles([file()])).toBe(false);
  });
});

describe("a stored 첨부", () => {
  it("is saved as its id alone and opens again as the same 첨부", () => {
    const { editor } = editorWith('<p>위</p><div data-attachment-id="att1"></div>', vi.fn());

    const stored = storedDoc(editor);
    expect(JSON.parse(stored).content[1]).toEqual({ type: "attachment", attrs: { attachmentId: "att1" } });
    expect(stored).not.toMatch(/https?:/u);

    const reopened = openEditor({ extensions: noteExtensions(), content: JSON.parse(stored) });
    expect(storedDoc(reopened)).toBe(stored);
  });
});

describe("the place of a file whose editor closed", () => {
  const LINES = "<p>가나</p><p></p><ul><li><p>다</p></li></ul>";
  it.each<[string, number, Place]>([
    ["at the start of a line", 1, { index: 0, isEmptyLine: false }],
    ["in the middle of a line", 2, { index: 1, isEmptyLine: false }],
    ["on an empty line", 5, { index: 1, isEmptyLine: true }],
    ["between two blocks", 4, { index: 1, isEmptyLine: false }],
    ["in a list", 9, { index: 3, isEmptyLine: false }],
  ])("%s", (_where, pos, place) => {
    const { editor } = editorWith(LINES, vi.fn());
    expect(placeOf(editor.state.doc, pos)).toEqual(place);
  });

  const body = (...texts: string[]): DocNode => ({
    type: "doc",
    content: texts.map((text) => (text ? { type: "paragraph", content: [{ type: "text", text }] } : { type: "paragraph" })),
  });
  const outline = (doc: DocNode) => doc.content?.map((b) => b.attrs?.attachmentId ?? b.content?.[0].text ?? "");

  it("takes the empty line, but not one that was written in since", () => {
    const place = { index: 1, isEmptyLine: true };
    const into = (doc: DocNode) => outline(withAttachmentAt(doc, placeIn(doc, place), "a"));
    expect(into(body("가", "", "나"))).toEqual(["가", "a", "나"]);
    expect(into(body("가", "새 글", "나"))).toEqual(["가", "a", "새 글", "나"]);
  });

  it("is past the line another file took, or went before", () => {
    const [first, second] = [
      { index: 1, isEmptyLine: true },
      { index: 2, isEmptyLine: false },
    ];
    for (const [line, expected] of [
      ["", ["가", "a", "b", "나"]],
      ["새 글", ["가", "a", "새 글", "b", "나"]],
    ] as const) {
      const doc = body("가", line, "나");
      const taken = placeIn(doc, first);
      expect(outline(withAttachmentAt(withAttachmentAt(doc, taken, "a"), placeAfter(second, taken), "b"))).toEqual(expected);
    }
  });

  it("is the end in a body that is shorter by now", () => {
    const place = { index: 5, isEmptyLine: false };
    expect(outline(withAttachmentAt(body("가"), place, "a"))).toEqual(["가", "a"]);
    const { editor } = editorWith("<p>가</p>", vi.fn());
    expect(positionOf(editor.state.doc, place)).toBe(editor.state.doc.content.size);
  });

  it.each([true, false])("keeps files in the order they go in (on an empty line: %s)", (isEmptyLine) => {
    const place = { index: 1, isEmptyLine };
    const one = withAttachmentAt(body("가", "", "나"), place, "a");
    const both = withAttachmentAt(one, placeAfter(place, place), "b");
    expect(outline(both)).toEqual(isEmptyLine ? ["가", "a", "b", "나"] : ["가", "a", "b", "", "나"]);
  });
});
