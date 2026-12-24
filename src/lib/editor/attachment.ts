/**
 * 첨부 in a 노트 body (issue #10): a block that holds only the 첨부's id.
 * The file's URL is looked up each time the block is shown, so nothing in a
 * stored body goes stale when a storage URL changes (ADR-0014).
 *
 * A file pasted or dropped into the editor gets its id first, from this
 * device or, if it cannot be kept there, by being uploaded. Until then a
 * placeholder stands where it will go; it is a decoration, not part of the
 * document, so a body saved meanwhile holds nothing of it.
 * Edits made meanwhile move the placeholder along with the text around it.
 * An 첨부 that comes back with nowhere to go is left alone: no body shows it,
 * so it is purged like any 첨부 no body shows (ADR-0019).
 */

import { Node, type Editor, type NodeViewRenderer } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

/** What stands where a purged 첨부 was, on screen and in an export (ADR-0024). */
export const MISSING_ATTACHMENT = "첨부를 찾을 수 없습니다";

export interface AttachmentAttrs {
  attachmentId: string | null;
}

export interface AttachmentOptions {
  /** How the block is drawn in the editor. Absent in headless use (tests). */
  nodeView: NodeViewRenderer | null;
  /** Make a file an 첨부 of this 노트, answering its id, which may be a local one (ADR-0026). Absent where nothing can be attached. */
  upload: ((file: File) => Promise<string>) | null;
  /** A file that could not be made one. Its placeholder is already gone. */
  onUploadError: (file: File, error: unknown) => void;
}

type Uploader = Pick<AttachmentOptions, "onUploadError"> & {
  upload: NonNullable<AttachmentOptions["upload"]>;
};

interface AttachmentStorage {
  /** What the 첨부 are called, whose blocks know what they show by now, and so are as tall as they will be. */
  answered: Map<string, string>;
}

declare module "@tiptap/core" {
  interface Storage {
    attachment: AttachmentStorage;
  }
  interface EditorEvents {
    attachmentAnswered: undefined;
  }
  interface Commands<ReturnType> {
    attachment: {
      /** Put each of `files` in at the cursor, once it has an id. */
      uploadFiles: (files: readonly File[]) => ReturnType;
    };
  }
}

export const Attachment = Node.create<AttachmentOptions, AttachmentStorage>({
  name: "attachment",
  group: "block",
  atom: true,
  draggable: true,

  addOptions() {
    return { nodeView: null, upload: null, onUploadError: () => {} };
  },

  addStorage() {
    return { answered: new Map() };
  },

  addAttributes() {
    return {
      attachmentId: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute("data-attachment-id"),
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs.attachmentId ? { "data-attachment-id": String(attrs.attachmentId) } : {},
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-attachment-id]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", { ...HTMLAttributes, class: "attachment" }];
  },

  renderText({ node }) {
    // Not `this.storage`, which is another one while the schema is made.
    return this.editor?.storage.attachment.answered.get(node.attrs.attachmentId) ?? "";
  },

  addNodeView() {
    return this.options.nodeView;
  },

  addCommands() {
    return {
      uploadFiles:
        (files) =>
        ({ view, state, dispatch }) => {
          const uploader = uploaderOf(this.options);
          if (!uploader || files.length === 0) return false;
          if (!dispatch) return true;
          for (const file of files) startUpload(view, file, state.selection.from, uploader);
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    const uploader = uploaderOf(this.options);
    if (!uploader) return [];
    return [
      new Plugin<DecorationSet>({
        key: UPLOADS,
        state: {
          init: () => DecorationSet.empty,
          apply: (tr, set) => {
            const mapped = set.map(tr.mapping, tr.doc);
            const meta = tr.getMeta(UPLOADS) as UploadMeta | undefined;
            switch (meta?.kind) {
              case "add":
                return mapped.add(tr.doc, [Decoration.widget(meta.at, () => placeholder(meta.name), { id: meta.id })]);
              case "remove":
                return mapped.remove(mapped.find(undefined, undefined, (spec) => spec.id === meta.id));
              default:
                return mapped;
            }
          },
        },
        props: {
          decorations: (state) => UPLOADS.getState(state),
          handlePaste: (view, event) => {
            const files = [...(event.clipboardData?.files ?? [])];
            // Copying from an office app or a page puts a picture of the
            // selection next to its text. The text is what was meant.
            if (files.length === 0 || event.clipboardData?.getData("text/plain")) return false;
            view.dispatch(view.state.tr.deleteSelection());
            for (const file of files) startUpload(view, file, view.state.selection.from, uploader);
            return true;
          },
          handleDrop: (view, event, _slice, moved) => {
            const files = [...(event.dataTransfer?.files ?? [])];
            if (moved || files.length === 0) return false;
            event.preventDefault();
            const at = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? view.state.selection.from;
            for (const file of files) startUpload(view, file, at, uploader);
            return true;
          },
        },
      }),
    ];
  },
});

/** For the block of `attachmentId` to say that it knows what it shows, and what that is called. */
export function markAnswered(editor: Editor, attachmentId: string, name: string): void {
  editor.storage.attachment.answered.set(attachmentId, name);
  editor.emit("attachmentAnswered", undefined);
}

/** Whether every 첨부 block in the editor knows what it shows. */
export function areAttachmentsAnswered(editor: Editor): boolean {
  const { answered } = editor.storage.attachment;
  let isWaiting = false;
  editor.state.doc.descendants(({ type, attrs }) => {
    if (type.name === "attachment" && attrs.attachmentId && !answered.has(attrs.attachmentId)) isWaiting = true;
  });
  return !isWaiting;
}

const UPLOADS = new PluginKey<DecorationSet>("attachmentUploads");

type UploadMeta = { kind: "add"; id: object; at: number; name: string } | { kind: "remove"; id: object };

const uploaderOf = ({ upload, onUploadError }: AttachmentOptions): Uploader | null => upload && { upload, onUploadError };

function placeholder(name: string): HTMLElement {
  const el = document.createElement("div");
  el.className = "attachment-uploading";
  el.setAttribute("role", "status");
  el.textContent = `${name} 올리는 중…`;
  return el;
}

/** Where the upload `id`'s placeholder is now, or null when the text around it was deleted. */
function placeholderAt(state: EditorState, id: object): number | null {
  const found = UPLOADS.getState(state)?.find(undefined, undefined, (spec) => spec.id === id) ?? [];
  return found.length > 0 ? found[0].from : null;
}

function startUpload(view: EditorView, file: File, at: number, { upload, onUploadError }: Uploader): void {
  const id = {};
  const remove: UploadMeta = { kind: "remove", id };
  view.dispatch(view.state.tr.setMeta(UPLOADS, { kind: "add", id, at, name: file.name } satisfies UploadMeta));
  upload(file).then(
    (attachmentId) => {
      const pos = view.isDestroyed ? null : placeholderAt(view.state, id);
      if (pos === null) {
        if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(UPLOADS, remove));
        return;
      }
      const tr = view.state.tr.setMeta(UPLOADS, remove);
      const block = view.state.schema.nodes.attachment.create({ attachmentId } satisfies AttachmentAttrs);
      const $pos = tr.doc.resolve(pos);
      const line = $pos.parent.isTextblock && $pos.depth > 0;
      // An empty line becomes the 첨부. At either end of a line it goes
      // beside the line rather than leaving an empty one; mid-line, the line
      // splits around it.
      if (line && $pos.parent.content.size === 0) tr.replaceWith($pos.before(), $pos.after(), block);
      else if (line && pos === $pos.end()) tr.insert($pos.after(), block);
      else if (line && pos === $pos.start()) tr.insert($pos.before(), block);
      else tr.insert(pos, block);
      view.dispatch(tr);
    },
    (error: unknown) => {
      if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(UPLOADS, remove));
      onUploadError(file, error);
    },
  );
}
