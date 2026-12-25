/** Once the server says there is no 구글 연결, the 일정 this device kept go too, though it was cut on another (ADR-0049). */

import { useForget, useQueryResult } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";

export function ForgetGoogle(): null {
  const { value: status, isFromDevice } = useQueryResult(api.googleCalendar.status, {});
  useForget(api.googleCalendar.page, !isFromDevice && status?.connection === null);
  return null;
}
