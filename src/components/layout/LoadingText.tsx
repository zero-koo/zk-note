/** What stands where a value has yet to arrive. */
import { useConnection } from "~/lib/connection";

export function LoadingText(): string {
  return useConnection().isOffline ? "연결되면 보입니다" : "불러오는 중…";
}
