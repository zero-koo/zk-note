/**
 * The button that puts a 템플릿 in a 노트 nothing is written in (ADR-0045). It
 * stands on the empty body, under its first line, and is gone with the first
 * letter. It goes by the 템플릿 this device kept, so it works offline.
 */
import type { ReactElement } from "react";
import { Link } from "@tanstack/react-router";
import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { api } from "../../../convex/_generated/api";
import { parseDoc } from "../../../convex/noteDoc";
import { insertTemplate, isBlank } from "~/lib/editor/template";
import { localDate } from "~/lib/local-date";
import { useQuery } from "~/lib/query-cache";
import { firstUnknown } from "../editor/UnknownBody";
import { Icon } from "../layout/icons";
import { BUTTON } from "../layout/ui";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";

export function StartFromTemplate({
  editor,
  date,
}: {
  editor: Editor;
  /** Of a 데일리 노트. Another 노트 goes by today. */
  date: string | undefined;
}): ReactElement | null {
  const templates = useQuery(api.noteTemplates.list, {});
  const isEmpty = useEditorState({ editor, selector: ({ editor }) => isBlank(editor.state.doc) });
  // What a newer app put in one would be lost on the way.
  const usable = (templates ?? []).filter(({ doc }) => !firstUnknown([parseDoc(doc)]));
  if (!isEmpty || usable.length === 0) return null;
  return (
    <div className="absolute top-[44px] left-0">
      <DropdownMenu>
        <DropdownMenuTrigger className={`${BUTTON} flex items-center gap-[6px] text-muted`}>
          <Icon name="fileDashed" size={14} />
          템플릿 넣기
        </DropdownMenuTrigger>
        {/* Once one is put in, the cursor is in the 노트 and the button is gone. */}
        <DropdownMenuContent align="start" finalFocus={() => !editor.isFocused}>
          {usable.map(({ _id, name, doc }) => (
            <DropdownMenuItem key={_id} onClick={() => insertTemplate(editor, parseDoc(doc), date ?? localDate(new Date()))}>
              <span className="max-w-[240px] truncate">{name}</span>
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem render={<Link to="/templates" />}>템플릿 관리</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
