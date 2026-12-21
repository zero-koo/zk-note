/**
 * How an 첨부 block is drawn: an image as itself, any other file as a card
 * with its name and size. The block holds only the 첨부's id, so the file and
 * its URL are looked up here each time it is shown (ADR-0014).
 *
 * Deleting it from the menu deletes the 첨부 and its stored file, not only
 * the block, so that delete is kept out of undo: undoing it would bring back
 * a block whose file is gone. A block that still names a missing 첨부 (one
 * deleted on another device, say) says so.
 */

import type { ReactElement, ReactNode } from "react";
import { useMutation } from "convex/react";
import { NodeViewWrapper, type ReactNodeViewProps } from "@tiptap/react";
import { api } from "../../../convex/_generated/api";
import { useCachedQuery } from "~/lib/query-cache";
import type { AttachmentAttrs } from "~/lib/editor/attachment";
import { usePlatform } from "~/lib/platform";
import { Icon } from "../layout/icons";
import { ICON_BUTTON_SM } from "../layout/ui";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";

export function AttachmentView({ node, editor, getPos }: ReactNodeViewProps): ReactElement {
  const { attachmentId } = node.attrs as AttachmentAttrs;
  const attachment = useCachedQuery(api.attachments.get, attachmentId ? { attachmentId } : "skip");
  const remove = useMutation(api.attachments.remove);
  const platform = usePlatform();

  const open = attachment ? () => void platform.openExternal(attachment.url) : undefined;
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
          <DropdownMenuItem onClick={open}>
            <Icon name="externalLink" className="text-muted" />
            원본 열기
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          onClick={() => {
            const at = getPos();
            if (typeof at === "number") {
              editor.view.dispatch(editor.state.tr.delete(at, at + node.nodeSize).setMeta("addToHistory", false));
            }
            if (attachment) void remove({ attachmentId: attachment._id });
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
    shown = <div className="attachment-card text-subtle">첨부 불러오는 중…</div>;
  } else if (!attachment) {
    shown = <div className="attachment-card attachment-missing">첨부를 찾을 수 없습니다</div>;
  } else if (attachment.mimeType.startsWith("image/")) {
    shown = <img src={attachment.url} alt={attachment.fileName} draggable={false} />;
  } else {
    shown = (
      <button type="button" className="attachment-card w-full text-left" onClick={open} title="원본 열기">
        <Icon name="file" size={20} className="text-muted" />
        <span className="min-w-0 flex-1 truncate">{attachment.fileName}</span>
        <span className="shrink-0 text-[12px] text-subtle tabular-nums">{fileSize(attachment.size)}</span>
      </button>
    );
  }

  return (
    <NodeViewWrapper className="attachment" data-attachment-id={attachmentId ?? undefined}>
      {shown}
      {menu}
    </NodeViewWrapper>
  );
}

function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
