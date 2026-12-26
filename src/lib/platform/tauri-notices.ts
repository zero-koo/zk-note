/** Notices of macOS, through the app's own commands (src-tauri/src/notices.rs). */

import { call, on } from "./tauri-app.ts";
import type { NoticePermission, OwnNotices } from "./types.ts";

/** Must match `OPENED_EVENT` in src-tauri/src/notices.rs. */
export const NOTICE_OPENED_EVENT = "notice-opened";

export const tauriNotices: OwnNotices = {
  by: "app",
  permission: () => call<NoticePermission>("notice_permission"),
  ask: () => call<NoticePermission>("notice_ask"),
  show: ({ title, body, tag, taskId }) => call("notice_show", { title, body, tag, taskId }),
  onOpened(listener) {
    const take = () =>
      void call<{ taskId: string | null } | null>("notice_take_opened").then(
        (opened) => opened && listener(opened.taskId ?? undefined),
        (error: unknown) => console.error("누른 알림을 알 수 없습니다:", error),
      );
    const stop = on(NOTICE_OPENED_EVENT, take);
    // One that opened the app was pressed before this page was there to hear.
    take();
    return stop;
  },
};
