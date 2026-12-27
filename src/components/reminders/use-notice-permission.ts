import { useCallback, useEffect, useState } from "react";
import type { NoticePermission, Notices } from "~/lib/platform/types.ts";

/** Whether this device lets the app tell of anything. Undefined until it is read. */
export function useNoticePermission(notices: Notices): {
  permission: NoticePermission | undefined;
  readAgain: () => Promise<void>;
} {
  const [permission, setPermission] = useState<NoticePermission>();
  const readAgain = useCallback(async () => {
    try {
      setPermission(await notices.permission());
    } catch (error) {
      console.error("알림 권한을 읽지 못했습니다:", error);
    }
  }, [notices]);
  useEffect(() => {
    void readAgain();
    // It is changed outside the app.
    const comeBack = () => void readAgain();
    window.addEventListener("focus", comeBack);
    return () => window.removeEventListener("focus", comeBack);
  }, [readAgain]);
  return { permission, readAgain };
}
