/** Where this device keeps what was written and is in no 노트 or 태스크 yet: each window or screen for writing has its own. */

import { androidCaptures } from "./android-captures.ts";
import { keptCaptures } from "./kept-captures.ts";
import type { PlatformAdapter, WaitingCaptures } from "./platform/types.ts";

/** `name` is what the 사용자 knows them by. */
export const waitingCaptures = ({ capture }: PlatformAdapter): { from: WaitingCaptures; name: string }[] => [
  ...(capture ? [{ from: capture, name: "빠른 캡처" }] : []),
  { from: keptCaptures, name: "적은 글" },
  { from: androidCaptures, name: "작은 창에 적은 글" },
];
