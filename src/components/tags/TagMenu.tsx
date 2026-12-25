/**
 * What can be done to a 태그 (ADR-0038): rename and delete. Both change the
 * text of every 노트 with it, so each says first how many that is. Only the
 * server knows, and neither can be done without it.
 */

import { useMutation } from "convex/react";
import { type ReactElement, type ReactNode, useEffect, useRef, useState } from "react";
import { useConnection, useEditLock } from "~/lib/connection.tsx";
import { lostOnReload } from "~/lib/reload.ts";
import { api } from "../../../convex/_generated/api.js";
import { isTag, isWithin, retaggedName, TAG_MAX_LENGTH, withAbove } from "../../../convex/tagText.ts";
import { useOutbox } from "../drafts/drafts-context.ts";
import { Icon } from "../layout/icons.tsx";
import { Bar, Loading } from "../layout/loading.tsx";
import { BUTTON, DANGER_BUTTON, FOCUS_RING } from "../layout/ui.ts";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "../ui/alert-dialog.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu.tsx";
import { useTaggedNotes, useTagUsage } from "./use-tags.ts";

export function TagMenu({
  tag,
  triggerClassName,
  onRenamed,
}: {
  tag: string;
  triggerClassName: string;
  /** With its new name, or null when it was deleted. */
  onRenamed: (to: string | null) => void;
}): ReactElement {
  const [asking, setAsking] = useState<"rename" | "remove" | null>(null);
  const lock = useServerLock();
  const isShown = useRef(false);
  useEffect(() => {
    isShown.current = true;
    return () => {
      isShown.current = false;
    };
  }, []);
  const done = (to: string | null) => {
    // The 사용자 may have gone elsewhere while the server was at it.
    if (!isShown.current) {
      return;
    }
    setAsking(null);
    onRenamed(to);
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger aria-label={`#${tag} 메뉴`} {...lock} className={triggerClassName}>
          <Icon name="more" size={14} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => setAsking("rename")}>
            <Icon name="pencil" size={14} className="text-muted" />
            이름 바꾸기
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setAsking("remove")} className="text-danger">
            <Icon name="trash" size={14} />
            지우기
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={asking !== null} onOpenChange={(open) => !open && setAsking(null)}>
        <AlertDialogContent>
          {asking === "rename" && <RenameForm tag={tag} onDone={done} />}
          {asking === "remove" && <RemoveForm tag={tag} onDone={() => done(null)} />}
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** Also locks once the server is lost: sent then, the change would be made at some later time, or never if the app closed. */
function useServerLock() {
  const { isOffline } = useConnection();
  return useEditLock(isOffline);
}

/**
 * What a change of `tag` waits for: how many 노트 it is, and for what was
 * written here to arrive. The server changes only what it has, so a body sent
 * after would bring the old 태그 back.
 */
function useChange(tag: string) {
  const usage = useTagUsage(tag);
  const lock = useServerLock();
  const unsent = useOutbox((outbox) => outbox.tags());
  const isUnsent = [...unsent.values()].some(({ tags }) => tags.some((had) => isWithin(had, tag)));
  return { usage, isUnsent, hint: lock.title, isReady: usage !== undefined && !lock.disabled && !isUnsent };
}

const LEADING_HASH = /^#/u;
const NAME_RULE = `띄어쓰기 없이 글자, 숫자, _, -, / 로 ${TAG_MAX_LENGTH}자까지 쓰고, 글자가 하나는 있어야 합니다. fff 같은 색 이름은 쓸 수 없습니다.`;

function RenameForm({ tag, onDone }: { tag: string; onDone: (to: string) => void }): ReactElement {
  const rename = useMutation(api.tags.rename);
  const { notes = [] } = useTaggedNotes();
  const { usage, isUnsent, hint, isReady } = useChange(tag);
  const [name, setName] = useState(tag);
  const [state, setState] = useState<"asking" | "sending" | "failed">("asking");
  const next = name.trim().replace(LEADING_HASH, "").normalize("NFC");
  const all = withAbove(notes.flatMap(({ tags }) => tags));
  const isTooLong = [...all].some((had) => (retaggedName(had, { from: tag, to: next }) ?? "").length > TAG_MAX_LENGTH);
  const isValid = isTag(next) && !isTooLong;
  const broken = isTooLong && isTag(next) ? "하위 태그의 이름이 너무 길어집니다." : NAME_RULE;
  const problem = next === "" || next === tag || isValid ? null : broken;

  const canSend = isValid && next !== tag && isReady && state !== "sending";

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!canSend) {
          return;
        }
        setState("sending");
        void rename({ from: tag, to: next }).then(
          () => onDone(next),
          () => setState("failed"),
        );
      }}
    >
      <AlertDialogTitle>태그 이름 바꾸기</AlertDialogTitle>
      <input
        aria-label="태그 이름"
        // biome-ignore lint/a11y/noAutofocus: The 사용자 has just asked to rename it.
        autoFocus={true}
        {...lostOnReload(tag)}
        onFocus={(e) => e.currentTarget.select()}
        value={name}
        aria-invalid={problem !== null}
        onChange={(e) => {
          setName(e.target.value);
          setState("asking");
        }}
        className={`mt-[12px] h-[30px] pointer-coarse:h-[44px] w-full rounded-md border border-border-strong bg-canvas px-[10px] text-[14px] ${FOCUS_RING}`}
      />
      {(problem !== null || state === "failed") && (
        <p role="alert" className="mt-[8px] text-[13px] text-danger">
          {problem ?? "이름을 바꾸지 못했습니다. 다시 해 보세요."}
        </p>
      )}
      <Usage usage={usage} isUnsent={isUnsent}>
        {(count) =>
          `${count} 글에서 #${tag} 태그가 바뀝니다. 하위 태그도 함께 바뀝니다.${
            next !== tag && all.has(next) ? ` #${next} 태그가 이미 있어 둘이 합쳐지고, 다시 나눌 수 없습니다.` : ""
          }`
        }
      </Usage>
      <Buttons>
        <button type="submit" disabled={!canSend} title={hint} className={`${BUTTON} font-semibold`}>
          이름 바꾸기
        </button>
      </Buttons>
    </form>
  );
}

function RemoveForm({ tag, onDone }: { tag: string; onDone: () => void }): ReactElement {
  const rename = useMutation(api.tags.rename);
  const { usage, isUnsent, hint, isReady } = useChange(tag);
  const [state, setState] = useState<"asking" | "sending" | "failed">("asking");
  return (
    <>
      <AlertDialogTitle>#{tag} 태그를 지울까요?</AlertDialogTitle>
      <Usage usage={usage} isUnsent={isUnsent}>
        {(count) => `${count} 글에서 # 만 떨어지고 글자는 남습니다. 하위 태그도 함께 지워집니다. 한 번에 되돌릴 수 없습니다.`}
      </Usage>
      {state === "failed" && (
        <p role="alert" className="mt-[8px] text-[13px] text-danger">
          태그를 지우지 못했습니다. 다시 해 보세요.
        </p>
      )}
      <Buttons>
        <button
          type="button"
          disabled={!isReady || state === "sending"}
          title={hint}
          onClick={() => {
            setState("sending");
            void rename({ from: tag, to: null }).then(onDone, () => setState("failed"));
          }}
          className={DANGER_BUTTON}
        >
          태그 지우기
        </button>
      </Buttons>
    </>
  );
}

/** What is about to change, said with how many 노트 that is once the server has counted them. */
function Usage({
  usage,
  isUnsent,
  children,
}: {
  usage: ReturnType<typeof useTagUsage>;
  isUnsent: boolean;
  children: (count: string) => string;
}): ReactElement {
  return (
    <AlertDialogDescription render={<div />}>
      {usage === undefined ? (
        <Loading>
          <div className="flex h-[42px] flex-col justify-around">
            <Bar className="w-full" />
            <Bar className="w-[56%]" />
          </div>
        </Loading>
      ) : (
        children(`노트 ${usage.notes}개${usage.inTrash > 0 ? `(휴지통의 ${usage.inTrash}개 포함)` : ""}의`)
      )}
      {isUnsent ? <p className="mt-[8px]">이 태그가 든 글을 아직 보내지 못했습니다. 보내고 나면 할 수 있습니다.</p> : null}
    </AlertDialogDescription>
  );
}

function Buttons({ children }: { children: ReactNode }): ReactElement {
  return (
    <div className="mt-[20px] flex justify-end gap-[8px]">
      <AlertDialogClose className={BUTTON}>취소</AlertDialogClose>
      {children}
    </div>
  );
}
