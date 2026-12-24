/** The line across the top while the server is out of reach, saying what that means for what is on screen. */
import type { ReactElement, ReactNode } from "react";
import { useConnection } from "~/lib/connection";

export function ConnectionNotice(): ReactElement | null {
  const { isConfirmed, isOffline } = useConnection();
  if (!isOffline) return null;
  return (
    <NoticeLine>
      {isConfirmed
        ? "서버와 연결이 끊겼습니다. 고친 내용은 다시 연결되면 보냅니다."
        : "서버에 연결되지 않아 마지막으로 본 내용을 보여 줍니다. 노트의 글과 제목, 태스크의 제목·상태·기한·상세·완료 조건은 고칠 수 있고, 나머지는 연결되면 고칠 수 있습니다."}
    </NoticeLine>
  );
}

export function NoticeLine({ children }: { children: ReactNode }): ReactElement {
  return (
    <p role="status" className="shrink-0 border-b bg-sidebar px-[16px] py-[6px] text-center text-[13px] text-muted">
      {children}
    </p>
  );
}
