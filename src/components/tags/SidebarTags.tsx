/**
 * 태그 in the sidebar and in the 노트 tab (zk-note#29): every 태그 in the 노트,
 * those under another a step in, folded or not as this device last had it.
 * Shown like the 프로젝트 above it (SidebarProjects), but there is no screen
 * for all of them, so the whole line folds.
 */
import { useEffect, useMemo, useRef, type ReactElement } from "react";
import { Link } from "@tanstack/react-router";
import { Icon } from "~/components/layout/icons";
import { Loading } from "~/components/layout/loading";
import { SaidAs } from "~/components/layout/SaidAs";
import { COUNT, ROW, ROW_SELECTED } from "~/components/layout/ui";
import { useStoredOpen } from "~/components/layout/use-stored-open";
import { SidebarRowsShape } from "~/components/sidebar/SidebarRowsShape";
import { tagRows, type TagRow } from "./tag-rows";
import { useOpenTag, useTaggedNotes } from "./use-tags";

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
      {isOpen && (
        // As tall as the list of 프로젝트 at most, for the same reasons.
        <div
          id={LIST_ID}
          className="-mx-[4px] my-[2px] max-h-[158px] scroll-py-[4px] overflow-y-auto p-[4px] pointer-coarse:max-h-[246px]"
        >
          {rows === undefined ? (
            <Loading className="py-[4px] pl-[22px] text-subtle">
              <div className="pl-[14px]">
                <SidebarRowsShape count={1} />
              </div>
            </Loading>
          ) : rows.length === 0 ? (
            <p className="flex h-[28px] items-center pl-[22px] text-[13px] text-subtle pointer-coarse:h-[44px]">
              노트에 #태그를 적으면 모입니다.
            </p>
          ) : (
            <ul aria-label="태그 바로가기">
              {rows.map((row) => (
                <Row key={row.tag} row={row} isActive={row.tag === active} />
              ))}
            </ul>
          )}
          {cut && <p className="py-[4px] pl-[22px] text-[12px] text-subtle">태그가 많아 일부만 보입니다.</p>}
        </div>
      )}
    </nav>
  );
}

function Row({ row: { tag, name, depth, notes }, isActive }: { row: TagRow; isActive: boolean }): ReactElement {
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (isActive) row.current?.scrollIntoView({ block: "nearest" });
  }, [isActive]);

  return (
    <li ref={row}>
      <Link
        to="/tags"
        search={{ tag }}
        aria-current={isActive ? "page" : undefined}
        className={`${ROW} ${isActive ? ROW_SELECTED : ""}`}
        style={{ paddingLeft: `${22 + depth * 14}px` }}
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
