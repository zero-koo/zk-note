/**
 * API 토큰 (ADR-0020): the 소유자 names a token for each agent, hands it to
 * that agent, and revokes it here. The token is made in this browser and only
 * its hash is sent, so it is on screen once, right after it is made.
 */

import { useMutation } from "convex/react";
import { type ReactElement, useEffect, useId, useState } from "react";
import { useEditLock } from "~/lib/connection.tsx";
import { noop } from "~/lib/noop.ts";
import { useQuery, useQueryResult } from "~/lib/query-cache.tsx";
import { guardReload } from "~/lib/reload.ts";
import { api } from "../../../convex/_generated/api.js";
import type { Id } from "../../../convex/_generated/dataModel.js";
import { hashToken, newToken, TOKEN_NAME_MAX, type TokenScope } from "../../../convex/tokenHash.ts";
import { useUnsentText } from "../drafts/use-unsent-text.ts";
import { Icon } from "../layout/icons.tsx";
import { Loading, RowsShape } from "../layout/loading.tsx";
import { BUTTON, FOCUS_RING, ICON_BUTTON_SM } from "../layout/ui.ts";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "../ui/alert-dialog.tsx";

/** What a token can be let do besides 태스크, as the form asks it and as its row says it. */
const SCOPES: { scope: TokenScope; ask: string; label: string }[] = [
  { scope: "chat", ask: "내 대화를 읽고 답하게 하기", label: "대화" },
  { scope: "notes", ask: "내 노트를 읽고, 만들고, 고치게 하기", label: "노트" },
];

/** The deployment's MCP route: its HTTP actions are served from `.convex.site`. */
export const MCP_URL = `${String(import.meta.env.VITE_CONVEX_URL ?? "").replace(/\.convex\.cloud\/?$/u, ".convex.site")}/mcp`;

export function ApiTokens(): ReactElement {
  const { value: tokens, isFromDevice } = useQueryResult(api.apiTokens.list, {});
  const create = useMutation(api.apiTokens.create);
  const revoke = useMutation(api.apiTokens.revoke);
  const lock = useEditLock(isFromDevice);
  const mayChat = useQuery(api.chats.isAllowed, {}) === true;
  const { text: name, write: setName, sent } = useUnsentText("token");
  const [scopes, setScopes] = useState<TokenScope[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [issued, setIssued] = useState<{ name: string; token: string } | null>(null);
  const [revoking, setRevoking] = useState<{ _id: Id<"apiTokens">; name: string } | null>(null);

  // Shown once. The next one, or leaving the screen, ends it.
  useEffect(() => (issued === null ? undefined : guardReload(async () => false)), [issued]);

  const issue = async () => {
    const trimmed = name.trim();
    if (trimmed === "") {
      return;
    }
    if (tokens?.some((had) => had.name === trimmed)) {
      setError(`「${trimmed}」 토큰이 이미 있습니다. 다른 이름을 붙이세요.`);
      return;
    }
    const token = newToken();
    try {
      await create({ name: trimmed, hash: await hashToken(token), scopes });
    } catch {
      setError("토큰을 만들지 못했습니다. 다시 해 보세요.");
      return;
    }
    setError(null);
    sent(name);
    setScopes([]);
    setIssued({ name: trimmed, token });
  };

  const titleId = useId();
  return (
    <section aria-labelledby={titleId}>
      <h2 id={titleId} className="text-[18px] font-semibold">
        API 토큰
      </h2>
      <p className="mt-[6px] text-[13px] text-muted">
        에이전트가 MCP 로 내 태스크와 프로젝트를 만들고 고칠 때 쓰는 열쇠입니다. 에이전트가 남긴 태스크와 댓글에는 토큰 이름이
        붙습니다.{mayChat && " 대화를 허락한 토큰은 내 대화도 읽고 답합니다."} 노트를 허락한 토큰은 내 모든 노트와 첨부를 읽고
        고치고, 휴지통에 넣고 복원합니다.
      </p>
      <CopyLine label="MCP 주소" value={MCP_URL} />

      <form
        aria-label="토큰 발급"
        className="mt-[20px]"
        onSubmit={(event) => {
          event.preventDefault();
          void issue();
        }}
      >
        <div className="flex gap-[8px]">
          <input
            aria-label="토큰 이름"
            placeholder="이름 (예: 워커)"
            value={name}
            maxLength={TOKEN_NAME_MAX}
            onChange={(event) => setName(event.target.value)}
            {...lock}
            className={`h-[30px] pointer-coarse:h-[44px] min-w-0 flex-1 rounded-md border border-border-strong bg-transparent px-[10px] text-[14px] ${FOCUS_RING}`}
          />
          <button type="submit" disabled={name.trim() === ""} {...lock} className={BUTTON}>
            발급
          </button>
        </div>
        <fieldset className="mt-[20px]">
          <legend className="mb-[4px] text-[12px] font-semibold text-muted">허락할 것</legend>
          {SCOPES.filter(({ scope }) => scope !== "chat" || mayChat).map(({ scope, ask }) => (
            <label
              key={scope}
              title={lock.title}
              className="flex min-h-[28px] pointer-coarse:min-h-[44px] items-center gap-[8px] text-[13px] text-muted"
            >
              <input
                type="checkbox"
                checked={scopes.includes(scope)}
                disabled={lock.disabled}
                onChange={(event) =>
                  setScopes((given) => (event.target.checked ? [...given, scope] : given.filter((other) => other !== scope)))
                }
                className={`size-[14px] shrink-0 accent-accent ${FOCUS_RING}`}
              />
              {ask}
            </label>
          ))}
        </fieldset>
      </form>
      {error ? (
        <p role="alert" className="mt-[8px] text-[13px] text-danger">
          {error}
        </p>
      ) : null}

      {issued ? (
        <div role="status" className="mt-[16px] rounded-lg border border-accent px-[14px] py-[12px]">
          <p className="text-[14px] font-semibold">「{issued.name}」 토큰을 발급했습니다</p>
          <p className="mt-[4px] text-[13px] text-muted">
            이 화면을 떠나면 다시 볼 수 없습니다. 지금 복사해 에이전트에 넣으세요.
          </p>
          <CopyLine label="토큰" value={issued.token} />
          <CopyLine
            label="Claude Code"
            value={`claude mcp add --transport http zk-note ${MCP_URL} --header "Authorization: Bearer ${issued.token}"`}
          />
          <div className="mt-[12px] flex justify-end">
            <button type="button" onClick={() => setIssued(null)} className={BUTTON}>
              다 복사했습니다
            </button>
          </div>
        </div>
      ) : null}

      {tokens === undefined && (
        <div className="mt-[28px]">
          <Loading className="text-[13px]">
            <RowsShape count={3} />
          </Loading>
        </div>
      )}
      {tokens?.length === 0 && <p className="mt-[28px] text-[14px] text-muted">발급한 토큰이 없습니다.</p>}
      {tokens !== undefined && tokens.length > 0 && (
        <ul aria-label="발급한 토큰" className="mt-[28px] overflow-hidden rounded-xl border">
          {tokens.map((token) => (
            <li
              key={token._id}
              className="flex min-h-[40px] pointer-coarse:min-h-[48px] items-center gap-[10px] border-t px-[12px] first:border-t-0"
            >
              <span className="min-w-0 flex-1 truncate text-[14px]">{token.name}</span>
              {SCOPES.filter(({ scope }) => token.scopes.includes(scope)).map(({ scope, label }) => (
                <span key={scope} className="rounded-sm bg-code-bg px-[6px] py-[1px] text-[12px] text-muted">
                  {label}
                </span>
              ))}
              <span className="text-[12px] text-subtle tabular-nums">
                {new Date(token._creationTime).toLocaleDateString("ko-KR")} 발급
              </span>
              <button
                type="button"
                aria-label={`${token.name} 토큰 폐기`}
                onClick={() => setRevoking(token)}
                {...lock}
                className={`touch-target h-[30px] shrink-0 rounded-md border border-danger px-[12px] text-[13px] text-danger hover:bg-hover not-data-locked:disabled:opacity-50 ${FOCUS_RING}`}
              >
                폐기
              </button>
            </li>
          ))}
        </ul>
      )}

      <AlertDialog open={revoking !== null} onOpenChange={(next) => !next && setRevoking(null)}>
        <AlertDialogContent>
          <AlertDialogTitle>「{revoking?.name}」 토큰을 폐기할까요?</AlertDialogTitle>
          <AlertDialogDescription>
            이 토큰을 쓰는 에이전트는 바로 거절됩니다. 이미 남긴 태스크와 댓글의 이름은 그대로 남습니다.
          </AlertDialogDescription>
          <div className="mt-[20px] flex justify-end gap-[8px]">
            <AlertDialogClose className={BUTTON}>취소</AlertDialogClose>
            <button
              type="button"
              onClick={() => {
                if (revoking) {
                  void revoke({ tokenId: revoking._id }).catch(noop);
                }
                setRevoking(null);
              }}
              className={`${BUTTON} border-danger font-semibold text-danger`}
            >
              폐기
            </button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

function CopyLine({ label, value }: { label: string; value: string }): ReactElement {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-[10px] flex items-center gap-[8px] rounded-md bg-sidebar px-[10px] py-[6px]">
      <span className="shrink-0 text-[12px] text-subtle">{label}</span>
      <code className="min-w-0 flex-1 truncate font-mono text-[12px]" title={value}>
        {value}
      </code>
      <button
        type="button"
        aria-label={`${label} 복사`}
        title={copied ? "복사했습니다" : "복사"}
        onClick={() =>
          void navigator.clipboard.writeText(value).then(
            () => setCopied(true),
            () => setCopied(false),
          )
        }
        className={ICON_BUTTON_SM}
      >
        <Icon name={copied ? "check" : "copy"} size={14} />
      </button>
    </div>
  );
}
