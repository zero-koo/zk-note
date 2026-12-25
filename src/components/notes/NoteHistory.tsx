/**
 * The 지난 기록 of a 노트 (ADR-0052, DESIGN.md 「지난 기록」): how it was at some
 * times of the last 30 days, and putting one of those back. On a phone the
 * list and the one chosen take turns.
 *
 * What is still on its way to the server goes first. Put back before that, the
 * 노트 would refuse it, and it would be a 충돌 사본 for nothing.
 */

import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { type ReactElement, useEffect, useMemo, useState } from "react";
import { useConnection, useEditLock } from "~/lib/connection.tsx";
import { useQuery, useQueryResult } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Id } from "../../../convex/_generated/dataModel.js";
import { docTaskIds, parseDoc } from "../../../convex/noteDoc.ts";
import { useDrafts, useOutbox } from "../drafts/drafts-context.ts";
import { NoteBodyShape } from "../editor/NoteShape.tsx";
import { firstUnknown, ReadBody } from "../editor/UnknownBody.tsx";
import { Icon } from "../layout/icons.tsx";
import { Bar, barWidth, Loading } from "../layout/loading.tsx";
import { BACK_LINK, BUTTON, FOCUS_RING, ICON_BUTTON, ROW_SELECTED } from "../layout/ui.ts";
import { useIsMobile } from "../layout/use-mobile.ts";
import { absoluteTime, dayAndClock } from "../tasks/timeline.ts";
import { Dialog, DialogContent, DialogTitle } from "../ui/dialog.tsx";

type Version = FunctionReturnType<typeof api.noteVersions.list>[number];

export function NoteHistory({
  noteId,
  onClose,
  onRestored,
}: {
  noteId: Id<"notes">;
  onClose: () => void;
  onRestored: (savedAt: number) => void;
}): ReactElement {
  const { outbox } = useDrafts();
  useEffect(() => outbox.flush(noteId), [outbox, noteId]);
  const { value: versions, isFromDevice } = useQueryResult(api.noteVersions.list, { noteId });
  const isMobile = useIsMobile();
  const [chosenId, setChosenId] = useState<Id<"noteVersions"> | null>(null);
  const chosen = versions?.find(({ _id }) => _id === chosenId) ?? (isMobile ? undefined : versions?.[0]);
  // One kept while this is open must not take the place of the one being read.
  if (chosen !== undefined && chosen._id !== chosenId && !isFromDevice) {
    setChosenId(chosen._id);
  }
  const isEmpty = versions?.length === 0;

  return (
    <Dialog open={true} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent
        className={`flex max-w-[min(960px,calc(100vw-32px))] flex-col ${isEmpty ? "" : "h-[min(760px,calc(100dvh-32px))]"}`}
      >
        <header className="flex h-[48px] shrink-0 items-center justify-between border-b pr-[10px] pl-[20px]">
          <DialogTitle>지난 기록</DialogTitle>
          <button type="button" aria-label="닫기" onClick={onClose} className={ICON_BUTTON}>
            <Icon name="x" />
          </button>
        </header>
        {isEmpty ? (
          <p className="p-[20px] text-muted">
            아직 지난 기록이 없습니다. 노트를 고치면 고치기 전 모습이 여기에 30일 동안 남습니다.
          </p>
        ) : (
          <div className="flex min-h-0 flex-1">
            {!(isMobile && chosen) && (
              <VersionList versions={versions} chosen={chosen} onChoose={({ _id }) => setChosenId(_id)} />
            )}
            {chosen !== undefined && (
              <Chosen
                key={chosen._id}
                noteId={noteId}
                version={chosen}
                onBack={isMobile ? () => setChosenId(null) : undefined}
                onRestored={() => {
                  onRestored(chosen.savedAt);
                  onClose();
                }}
              />
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function VersionList({
  versions,
  chosen,
  onChoose,
}: {
  versions: Version[] | undefined;
  chosen: Version | undefined;
  onChoose: (version: Version) => void;
}): ReactElement {
  const now = Date.now();
  return (
    <div className="flex w-[240px] shrink-0 flex-col overflow-y-auto border-r p-[8px] mobile:w-full mobile:border-r-0">
      {versions === undefined ? (
        <Loading className="p-[8px] text-[13px]">
          <div className="flex flex-col gap-[28px] p-[12px]">
            {[0, 1, 2, 3].map((i) => (
              <Bar key={i} className={barWidth(i)} />
            ))}
          </div>
        </Loading>
      ) : (
        <ul aria-label="지난 기록">
          {versions.map((version) => (
            <li key={version._id}>
              <button
                type="button"
                aria-current={version._id === chosen?._id}
                title={absoluteTime(version.savedAt)}
                onClick={() => onChoose(version)}
                className={`flex min-h-[48px] w-full flex-col justify-center gap-[2px] rounded-md px-[12px] py-[6px] text-left tabular-nums hover:bg-hover ${FOCUS_RING} ${
                  version._id === chosen?._id ? ROW_SELECTED : ""
                }`}
              >
                <span>{dayAndClock(version.savedAt, now)}</span>
                <span className="text-[12px] font-normal break-words text-muted">{aboutOf(version, now)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-auto px-[12px] pt-[12px] pb-[4px] text-[12px] text-subtle">30일이 지난 것은 지워집니다.</p>
    </div>
  );
}

function aboutOf({ by, length }: Version, now: number): string {
  const size = `${length.toLocaleString("ko-KR")}자`;
  if (by === undefined) {
    return size;
  }
  return `${by.kind === "agent" ? `${by.name} 에이전트가 고침` : `${dayAndClock(by.savedAt, now)} 모습으로 되돌림`} · ${size}`;
}

function Chosen({
  noteId,
  version,
  onBack,
  onRestored,
}: {
  noteId: Id<"notes">;
  version: Version;
  onBack?: () => void;
  onRestored: () => void;
}): ReactElement {
  const kept = useQuery(api.noteVersions.get, { versionId: version._id });
  const restore = useMutation(api.noteVersions.restore);
  const isUnsent = useOutbox((outbox) => outbox.body(noteId) !== undefined);
  // Not left for Convex to hold: what is written elsewhere meanwhile is newer than this.
  const { isReachable } = useConnection();
  const lock = useEditLock(!isReachable);
  const [outcome, setOutcome] = useState<"restoring" | "same" | "failed" | null>(null);

  const putBack = async () => {
    setOutcome("restoring");
    try {
      const { status } = await restore({ versionId: version._id });
      if (status === "same") {
        setOutcome("same");
      } else {
        onRestored();
      }
    } catch (error) {
      console.error("되돌리기 실패:", error);
      setOutcome("failed");
    }
  };

  return (
    <section aria-label={`${dayAndClock(version.savedAt, Date.now())} 모습`} className="flex min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-x-[12px] gap-y-[6px] border-b px-[20px] py-[10px]">
        {onBack !== undefined && (
          <button type="button" onClick={onBack} className={BACK_LINK}>
            <Icon name="chevronLeft" size={14} />
            목록
          </button>
        )}
        <h3 className="font-semibold tabular-nums">{dayAndClock(version.savedAt, Date.now())}</h3>
        <button
          type="button"
          onClick={() => void putBack()}
          disabled={!kept || isUnsent || outcome === "restoring"}
          {...lock}
          className={`${BUTTON} ml-auto font-semibold`}
        >
          이 모습으로 되돌리기
        </button>
        <p role="status" className="w-full text-[13px] text-muted empty:hidden">
          {isUnsent && "방금 고친 글을 저장하면 되돌릴 수 있습니다."}
          {outcome === "same" && "지금 노트와 같은 모습입니다."}
        </p>
        {outcome === "failed" && (
          <p role="alert" className="w-full text-[13px] text-danger">
            되돌리지 못했습니다. 다시 해 보세요.
          </p>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-[20px]">
        {kept === undefined && (
          <Loading>
            <NoteBodyShape />
          </Loading>
        )}
        {kept === null && <p className="text-muted">30일이 지나 지워진 기록입니다.</p>}
        {kept && <Kept stored={kept.doc} />}
      </div>
    </section>
  );
}

function Kept({ stored }: { stored: string }): ReactElement {
  const doc = useMemo(() => parseDoc(stored), [stored]);
  const taskIds = useMemo(() => docTaskIds(doc), [doc]);
  const tasks = useQuery(api.tasks.lookup, taskIds.length > 0 ? { taskIds } : "skip");
  const gone = tasks?.filter(({ task }) => task === null).length ?? 0;
  return (
    <>
      {taskIds.length > 0 && (
        <p className="mb-[16px] text-[13px] text-muted">
          태스크는 지금의 제목, 상태, 상세로 보입니다. 되돌려도 태스크는 바뀌지 않습니다.
          {gone > 0 && ` 완전히 지워진 태스크 ${gone}개는 빈 체크박스로 남습니다.`}
        </p>
      )}
      {firstUnknown([doc]) !== undefined && (
        <p className="mb-[16px] text-[13px] text-muted">
          새 버전에서 쓴 내용이 있어 일부가 보이지 않습니다. 되돌리면 그 내용도 함께 돌아옵니다.
        </p>
      )}
      <ReadBody doc={doc} label="지난 모습" />
    </>
  );
}
