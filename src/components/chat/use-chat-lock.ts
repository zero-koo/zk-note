import { useConnection, useEditLock } from "~/lib/connection.tsx";

/**
 * `useEditLock`, and locked too whenever the server is out of reach. An edit
 * can wait for the connection; a 말 to the 봇 that leaves hours later is not
 * what was meant.
 */
export function useChatLock(): ReturnType<typeof useEditLock> {
  const { isOffline } = useConnection();
  return useEditLock(isOffline);
}
