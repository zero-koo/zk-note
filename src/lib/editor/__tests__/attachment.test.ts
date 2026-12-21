/**
 * 첨부 blocks on the real extension set: a file goes in once its upload
 * lands, and a stored body holds the 첨부's id and nothing that goes stale.
 */
import { describe, it, expect, vi } from "vitest";
import { Editor } from "@tiptap/core";
import { noteExtensions, storedDoc } from "../extensions";
import type { DocNode } from "../../../../convex/noteDoc";

/** An upload the test settles by hand. */
function pendingUpload() {
  let settle!: { resolve: (id: string) => void; reject: (error: Error) => void };
  const upload = vi.fn(
    () =>
      new Promise<string>((resolve, reject) => {
        settle = { resolve, reject };
      }),
  );
  return { upload, settle: () => settle };
}

function editorWith(content: string, upload: (file: File) => Promise<string>) {
  const onUploadError = vi.fn();
  const discard = vi.fn();
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: noteExtensions({ attachments: { upload, discard, onUploadError } }),
    content,
  });
  return { editor, onUploadError, discard };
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
    expect(onUploadError).toHaveBeenCalledWith(failing);
  });

  it("deletes the uploaded 첨부 again when the text it was going next to is gone", async () => {
    const { upload, settle } = pendingUpload();
    const { editor, discard } = editorWith("<p>지울 줄</p><p>남는 줄</p>", upload);
    editor.commands.setTextSelection(3);

    editor.commands.uploadFiles([file()]);
    editor.commands.deleteRange({ from: 0, to: 7 });
    settle().resolve("att1");
    await landed();

    expect(discard).toHaveBeenCalledWith("att1");
    expect(blocks(editor).some((b) => b.type === "attachment")).toBe(false);
  });

  it("deletes the uploaded 첨부 again when the editor closed meanwhile", async () => {
    const { upload, settle } = pendingUpload();
    const { editor, discard } = editorWith("<p>본문</p>", upload);

    editor.commands.uploadFiles([file()]);
    editor.destroy();
    settle().resolve("att1");
    await landed();

    expect(discard).toHaveBeenCalledWith("att1");
  });

  it("does nothing where nothing can be attached", () => {
    const editor = new Editor({ extensions: noteExtensions(), content: "<p>본문</p>" });
    expect(editor.commands.uploadFiles([file()])).toBe(false);
  });
});

describe("a stored 첨부", () => {
  it("is saved as its id alone and opens again as the same 첨부", () => {
    const { editor } = editorWith('<p>위</p><div data-attachment-id="att1"></div>', vi.fn());

    const stored = storedDoc(editor);
    expect(JSON.parse(stored).content[1]).toEqual({ type: "attachment", attrs: { attachmentId: "att1" } });
    expect(stored).not.toMatch(/https?:/);

    const reopened = new Editor({ extensions: noteExtensions(), content: JSON.parse(stored) });
    expect(storedDoc(reopened)).toBe(stored);
  });
});
