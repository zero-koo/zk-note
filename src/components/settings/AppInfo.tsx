/** 앱 정보: which build this is, and the new version there is, for one the 사용자 put off (ADR-0006). */
import { type ReactElement, type ReactNode, useId } from "react";
import { BUILD_INFO } from "~/lib/build-info.ts";
import { BUTTON } from "../layout/ui.ts";
import { useUpdates } from "../updates.tsx";

const BUILT_AT = new Intl.DateTimeFormat("ko-KR", { dateStyle: "long", timeStyle: "short" });

export function AppInfo(): ReactElement {
  const { found, install } = useUpdates();
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="mb-[48px]">
      <h2 id={titleId} className="text-[18px] font-semibold">
        앱 정보
      </h2>
      <dl className="mt-[12px] overflow-hidden rounded-xl border *:first:border-t-0">
        {BUILD_INFO === null && <Row title="버전">개발 서버</Row>}
        {BUILD_INFO?.version ? <Row title="버전">{BUILD_INFO.version}</Row> : null}
        {BUILD_INFO ? <Row title="빌드한 날짜">{BUILT_AT.format(new Date(BUILD_INFO.builtAt))}</Row> : null}
        {BUILD_INFO?.commit ? (
          <Row title="커밋">
            <span className="font-mono text-[13px]">{BUILD_INFO.commit.slice(0, 7)}</span>
          </Row>
        ) : null}
        {found !== null && (
          <Row title="새 버전">
            {found.update.version}
            <button
              type="button"
              // While the prompt asks, only its button says what would be lost.
              disabled={found.stage === "installing" || found.stage === "wouldLose"}
              onClick={() => void install()}
              className={`${BUTTON} ml-[12px]`}
            >
              {found.update.installLabel}
            </button>
          </Row>
        )}
      </dl>
    </section>
  );
}

function Row({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <div className="flex min-h-[48px] items-center justify-between gap-[12px] border-t px-[12px] py-[6px] text-[14px]">
      <dt className="shrink-0">{title}</dt>
      <dd className="flex min-w-0 items-center text-muted tabular-nums">{children}</dd>
    </div>
  );
}
