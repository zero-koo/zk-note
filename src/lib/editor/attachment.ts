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
 * An editor that closes first hands the file on, with where it was to go.
 * An 첨부 that comes back with nowhere to go is left alone: no body shows it,
 * so it is purged like any 첨부 no body shows (ADR-0019).
 */

import { type Editor, Node, type NodeViewRenderer } from "@tiptap/core";
import { type EditorState, Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import type { AttachingFile } from "../attaching.ts";
import { type LeftFile, placeOf, positionOf } from "./attachment-place.ts";

/** What stands where a purged 첨부 was, on screen, in a copy and in an export (ADR-0024). */
export const MISSING_ATTACHMENT = "첨부를 찾을 수 없습니다";

export interface AttachmentAttrs {
  attachmentId: string | null;
}

export interface AttachmentOptions {
  /** How the block is drawn in the editor. Absent in headless use (tests). */
  nodeView: NodeViewRenderer | null;
  /** Make a file an 첨부 of this 노트, whose id may be a local one (ADR-0026). Absent where nothing can be attached. */
  upload: ((file: File) => AttachingFile) | null;
  /** A file that could not be made one, to be told of and ended. Its placeholder is already gone. */
  onUploadError: (attaching: AttachingFile, error: unknown) => void;
  /** The editor closes with this file still on its way. It is no longer this editor's to put in. */
  onLeft: (left: LeftFile) => void;
}

type Uploader = Pick<AttachmentOptions, "onUploadError"> & {
  upload: NonNullable<AttachmentOptions["upload"]>;
};

interface AttachmentStorage {
  /** The names of the 첨부 whose blocks know what they show by now, and so are as tall as they will be. */
  names: Map<string, string>;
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
      /** Go on with files an editor that closed had left. */
      takeLeftFiles: (left: readonly LeftFile[]) => ReturnType;
    };
  }
}

export const Attachment = Node.create<AttachmentOptions, AttachmentStorage>({
  name: "attachment",
  group: "block",
  atom: true,
  draggable: true,

  addOptions() {
    return {
      nodeView: null,
      upload: null,
      onUploadError: (attaching) => attaching.end("lost"),
      onLeft: ({ attaching }) => attaching.end("lost"),
    };
  },

  addStorage() {
    return { names: new Map() };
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

  addNodeView() {
    return this.options.nodeView;
  },

  addCommands() {
    return {
      uploadFiles:
        (files) =>
        ({ view, state, dispatch }) => {
          const uploader = uploaderOf(this.options);
          if (!uploader || files.length === 0) {
            return false;
          }
          if (!dispatch) {
            return true;
          }
          for (const file of files) {
            startUpload(view, file, state.selection.from, uploader);
          }
          return true;
        },
      takeLeftFiles:
        (left) =>
        ({ view, state, dispatch }) => {
          if (!dispatch) {
            return true;
          }
          for (const { attaching, place } of left) {
            follow(view, attaching, positionOf(state.doc, place), this.options.onUploadError);
          }
          return true;
        },
    };
  },

  onDestroy() {
    const { state } = this.editor;
    for (const { from, spec } of UPLOADS.getState(state)?.find() ?? []) {
      this.options.onLeft({ attaching: spec.attaching as AttachingFile, place: placeOf(state.doc, from) });
    }
  },

  addProseMirrorPlugins() {
    const uploader = uploaderOf(this.options);
    if (!uploader) {
      return [];
    }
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
                return mapped.add(tr.doc, [
                  Decoration.widget(meta.at, () => placeholder(meta.attaching.file.name), { attaching: meta.attaching }),
                ]);
              case "remove":
                return mapped.remove(mapped.find(undefined, undefined, (spec) => spec.attaching === meta.attaching));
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
            if (files.length === 0 || event.clipboardData?.getData("text/plain")) {
              return false;
            }
            view.dispatch(view.state.tr.deleteSelection());
            for (const file of files) {
              startUpload(view, file, view.state.selection.from, uploader);
            }
            return true;
          },
          handleDrop: (view, event, _slice, moved) => {
            const files = [...(event.dataTransfer?.files ?? [])];
            if (moved || files.length === 0) {
              return false;
            }
            event.preventDefault();
            const at = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? view.state.selection.from;
            for (const file of files) {
              startUpload(view, file, at, uploader);
            }
            return true;
          },
        },
      }),
    ];
  },
});

/** For the block of `attachmentId` to say that it knows what it shows, and what that is called. */
export function markAnswered(editor: Editor, attachmentId: string, name: string): void {
  editor.storage.attachment.names.set(attachmentId, name);
  editor.emit("attachmentAnswered", undefined);
}

/** Whether every 첨부 block in the editor knows what it shows. */
export function areAttachmentsAnswered(editor: Editor): boolean {
  const { names } = editor.storage.attachment;
  let isWaiting = false;
  editor.state.doc.descendants(({ type, attrs }) => {
    if (type.name === "attachment" && attrs.attachmentId && !names.has(attrs.attachmentId)) {
      isWaiting = true;
    }
  });
  return !isWaiting;
}

const UPLOADS = new PluginKey<DecorationSet>("attachmentUploads");

type UploadMeta = { kind: "add"; attaching: AttachingFile; at: number } | { kind: "remove"; attaching: AttachingFile };

const uploaderOf = ({ upload, onUploadError }: AttachmentOptions): Uploader | null => upload && { upload, onUploadError };

function placeholder(name: string): HTMLElement {
  const el = document.createElement("div");
  el.className = "attachment-uploading";
  el.setAttribute("role", "status");
  el.textContent = `${name} 올리는 중…`;
  return el;
}

/** Where the placeholder of `attaching` is now, or null when the text around it was deleted. */
function placeholderAt(state: EditorState, attaching: AttachingFile): number | null {
  const found = UPLOADS.getState(state)?.find(undefined, undefined, (spec) => spec.attaching === attaching) ?? [];
  return found.length > 0 ? found[0].from : null;
}

function startUpload(view: EditorView, file: File, at: number, { upload, onUploadError }: Uploader): void {
  follow(view, upload(file), at, onUploadError);
}

/** Show `attaching` at `at` until it is an 첨부, then put that there. */
function follow(view: EditorView, attaching: AttachingFile, at: number, onUploadError: Uploader["onUploadError"]): void {
  const remove: UploadMeta = { kind: "remove", attaching };
  view.dispatch(view.state.tr.setMeta(UPLOADS, { kind: "add", attaching, at } satisfies UploadMeta));
  attaching.id.then(
    (attachmentId) => {
      const pos = placeholderAt(view.state, attaching);
      if (pos === null) {
        return attaching.end("done");
      }
      if (view.isDestroyed) {
        return;
      }
      const tr = view.state.tr.setMeta(UPLOADS, remove);
      const block = view.state.schema.nodes.attachment.create({ attachmentId } satisfies AttachmentAttrs);
      const $pos = tr.doc.resolve(pos);
      const line = $pos.parent.isTextblock && $pos.depth > 0;
      // An empty line becomes the 첨부. At either end of a line it goes
      // beside the line rather than leaving an empty one; mid-line, the line
      // splits around it.
      if (line && $pos.parent.content.size === 0) {
        tr.replaceWith($pos.before(), $pos.after(), block);
      } else if (line && pos === $pos.end()) {
        tr.insert($pos.after(), block);
      } else if (line && pos === $pos.start()) {
        tr.insert($pos.before(), block);
      } else {
        tr.insert(pos, block);
      }
      view.dispatch(tr);
      attaching.end("done");
    },
    (error: unknown) => {
      if (view.isDestroyed && placeholderAt(view.state, attaching) !== null) {
        return;
      }
      if (!view.isDestroyed) {
        view.dispatch(view.state.tr.setMeta(UPLOADS, remove));
      }
      onUploadError(attaching, error);
    },
  );
}
