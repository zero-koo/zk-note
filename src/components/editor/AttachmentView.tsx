/**
 * How an 첨부 block is drawn: an image as itself, any other file as a card
 * with its name and size. The block holds only the 첨부's id, so the file and
 * its URL are looked up here each time it is shown (ADR-0014). Without the
 * server, only a file seen before or put in here is there to show or save
 * (ADR-0026).
 *
 * Deleting it from the menu deletes the block, as Backspace would. The 첨부
 * itself lives while any body shows it and is purged a while after none does
 * (ADR-0019), so ⌘Z brings it back whole. A block that still names a missing
 * 첨부 (one purged meanwhile, say) says so.
 */

import { NodeViewWrapper, type ReactNodeViewProps } from "@tiptap/react";
import { type ReactElement, type ReactNode, useEffect, useState } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "~/components/ui/dropdown-menu.tsx";
import { NO_URL, type RemoteFile, useAttachmentFiles } from "~/lib/attachment-files.ts";
import { useConnection, useOutboxLock } from "~/lib/connection.tsx";
import { type AttachmentAttrs, MISSING_ATTACHMENT, markAnswered } from "~/lib/editor/attachment.ts";
import { usePlatform } from "~/lib/platform/index.tsx";
import { useQueryResult } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import { useNewIds } from "../drafts/new-ids.ts";
import { Icon } from "../layout/icons.tsx";
import { Spinner } from "../layout/loading.tsx";
import { ICON_BUTTON_SM } from "../layout/ui.ts";
import { AttachmentImage } from "./AttachmentImage.tsx";

const UNAVAILABLE = "연결되면 볼 수 있습니다";

export function AttachmentView({ node, editor, getPos }: ReactNodeViewProps): ReactElement {
  const { attachmentId } = node.attrs as AttachmentAttrs;
  const { value: attachment, isFromDevice } = useQueryResult(api.attachments.get, attachmentId ? { attachmentId } : "skip");
  const files = useAttachmentFiles();
  const lock = useOutboxLock();
  const { isOffline } = useConnection();
  const { keyOf } = useNewIds();
  const open = useOpenFile(attachment ?? null);

  // The server says it is gone, or was never the 사용자's.
  const isGone = attachment === null && !isFromDevice;
  useEffect(() => {
    if (isGone && attachmentId) {
      files.remove(attachmentId);
    }
  }, [files, isGone, attachmentId]);

  const name = attachment === null ? MISSING_ATTACHMENT : attachment?.fileName;
  useEffect(() => {
    if (name !== undefined && attachmentId) {
      markAnswered(editor, attachmentId, name);
    }
  }, [editor, name, attachmentId]);

  const menu = (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="첨부 메뉴"
        title="첨부 메뉴"
        className={`attachment-menu absolute top-[12px] right-[12px] bg-surface ${ICON_BUTTON_SM}`}
      >
        <Icon name="more" size={14} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label="첨부">
        {open && (
          <DropdownMenuItem onClick={open.run}>
            <Icon name={open.icon} className="text-muted" />
            {open.label}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          {...lock}
          onClick={() => {
            const at = getPos();
            if (typeof at === "number") {
              editor.view.dispatch(editor.state.tr.delete(at, at + node.nodeSize));
            }
          }}
        >
          <Icon name="trash" className="text-muted" />
          첨부 삭제
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  let shown: ReactNode;
  if (attachment === undefined && attachmentId) {
    shown = <div className="attachment-card text-subtle">{isOffline ? UNAVAILABLE : <Spinner size={20} />}</div>;
  } else if (attachment) {
    const about = open ? fileSize(attachment.size) : UNAVAILABLE;
    const card = (
      <button
        type="button"
        className="attachment-card w-full text-left"
        disabled={!open}
        onClick={open?.run}
        title={open?.label ?? UNAVAILABLE}
      >
        <Icon name="file" size={20} className="text-muted" />
        <span className="min-w-0 flex-1 truncate">{attachment.fileName}</span>
        <span className="shrink-0 text-[12px] text-subtle tabular-nums">{about}</span>
      </button>
    );
    shown = attachment.mimeType.startsWith("image/") ? (
      <AttachmentImage key={keyOf(attachment._id)} file={attachment} alt={attachment.fileName} unavailable={card} />
    ) : (
      card
    );
  } else {
    shown = <div className="attachment-card attachment-missing">{MISSING_ATTACHMENT}</div>;
  }

  return (
    <NodeViewWrapper className="attachment" data-attachment-id={attachmentId ?? undefined}>
      {shown}
      {menu}
    </NodeViewWrapper>
  );
}

/**
 * What opening the 첨부 does, or null while it cannot be: its URL opens in the
 * browser, and the file is kept meanwhile. Without the server, or before it
 * has the file, the one on this device is saved where the 사용자 says. It is not
 * opened in the app, where a page or a drawing among them would run as the app
 * itself.
 */
function useOpenFile(
  attachment: (RemoteFile & { fileName: string }) | null,
): { label: string; icon: "externalLink" | "download"; run: () => void } | null {
  const files = useAttachmentFiles();
  const platform = usePlatform();
  const { isOffline } = useConnection();
  const { keyOf } = useNewIds();
  // The same once it is uploaded, so that nothing is looked up anew then.
  const id = attachment ? keyOf(attachment._id) : undefined;
  const isFromHere = isOffline || attachment?.url === NO_URL;
  const [isKept, setIsKept] = useState(false);
  useEffect(() => {
    if (!isFromHere || id === undefined) {
      return;
    }
    let isStale = false;
    void files.has(id).then((has) => !isStale && setIsKept(has));
    return () => {
      isStale = true;
      setIsKept(false);
    };
  }, [files, id, isFromHere]);

  if (attachment === null || id === undefined) {
    return null;
  }
  if (!isFromHere) {
    return {
      label: "원본 열기",
      icon: "externalLink",
      run: () => {
        void platform.openExternal(attachment.url);
        void files.fetch(attachment);
      },
    };
  }
  if (!isKept) {
    return null;
  }
  return {
    label: "파일로 저장",
    icon: "download",
    run: () =>
      void files
        .read(id)
        .then((blob) => blob && platform.saveFile(attachment.fileName, blob))
        .catch((error: unknown) => console.error("첨부를 저장하지 못했습니다:", error)),
  };
}

function fileSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
