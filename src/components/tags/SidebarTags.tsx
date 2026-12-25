/**
 * 태그 in the sidebar and in the 노트 tab (zk-note#29): every 태그 in the 노트,
 * those under another a step in, folded or not as this device last had it.
 * Shown like the 프로젝트 above it (SidebarProjects), but there is no screen
 * for all of them, so the whole line folds.
 */

import { Link } from "@tanstack/react-router";
import { type ReactElement, useMemo } from "react";
import { Icon } from "~/components/layout/icons.tsx";
import { Loading } from "~/components/layout/loading.tsx";
import { SaidAs } from "~/components/layout/SaidAs.tsx";
import { COUNT, indent, ROW, ROW_SELECTED } from "~/components/layout/ui.ts";
import { useStoredOpen } from "~/components/layout/use-stored-open.ts";
import { ShortList, useShownRow } from "~/components/sidebar/ShortList.tsx";
import { SidebarRowsShape } from "~/components/sidebar/SidebarRowsShape.tsx";
import { type TagRow, tagRows } from "./tag-rows.ts";
import { useOpenTag, useTaggedNotes } from "./use-tags.ts";

const TAGS_KEY = "zk-note.shell.tags";
const LIST_ID = "sidebar-tags";

export function SidebarTags(): ReactElement {
  const { notes, cut } = useTaggedNotes();
  const rows = useMemo(() => notes && tagRows(notes), [notes]);
  const active = useOpenTag();
  const [isOpen, toggle] = useStoredOpen(TAGS_KEY, true);

  return (
    <nav aria-label="태그" className="shrink-0 px-[8px] pt-[8px]">
      <button
        type="button"
        title={isOpen ? "태그 목록 접기" : "태그 목록 펼치기"}
        aria-expanded={isOpen}
        aria-controls={isOpen ? LIST_ID : undefined}
        onClick={toggle}
        className={`${ROW} w-full pr-[8px] font-medium pointer-coarse:pr-[15px]`}
      >
        <Icon name="tag" className="text-subtle" />
        <span className="min-w-0 flex-1 truncate text-left">태그</span>
        <Icon name={isOpen ? "chevronDown" : "chevronRight"} size={14} className="text-subtle" />
      </button>
      {isOpen ? (
        <ShortList id={LIST_ID}>
          {rows === undefined && (
            <Loading className="py-[4px] pl-[22px] text-subtle">
              <div className="pl-[14px]">
                <SidebarRowsShape count={1} />
              </div>
            </Loading>
          )}
          {rows?.length === 0 && (
            <p className="flex h-[28px] items-center pl-[22px] text-[13px] text-subtle pointer-coarse:h-[44px]">
              노트에 #태그를 적으면 모입니다.
            </p>
          )}
          {rows !== undefined && rows.length > 0 && (
            <ul aria-label="태그 바로가기">
              {rows.map((row) => (
                <Row key={row.tag} row={row} isActive={row.tag === active} />
              ))}
            </ul>
          )}
          {cut ? <p className="py-[4px] pl-[22px] text-[12px] text-subtle">태그가 많아 일부만 보입니다.</p> : null}
        </ShortList>
      ) : null}
    </nav>
  );
}

function Row({ row: { tag, name, depth, notes }, isActive }: { row: TagRow; isActive: boolean }): ReactElement {
  const row = useShownRow(isActive);

  return (
    <li ref={row}>
      <Link
        to="/tags"
        search={{ tag }}
        aria-current={isActive ? "page" : undefined}
        className={`${ROW} ${isActive ? ROW_SELECTED : ""}`}
        style={{ paddingLeft: indent(depth + 1) }}
      >
        <span aria-hidden="true" className="w-[12px] shrink-0 text-center font-normal text-subtle">
          #
        </span>
        <SaidAs className="min-w-0 flex-1 truncate" label={tag}>
          {name}
        </SaidAs>
        <SaidAs className={COUNT} label={`노트 ${notes}개`}>
          {notes}
        </SaidAs>
      </Link>
    </li>
  );
}
