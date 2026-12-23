/**
 * What the app may do for want of the server (ADR-0026).
 *
 * The app opens on what this device kept, before the server has accepted the
 * session. Until then it subscribes to nothing (ADR-0002) and takes no edit.
 * Once accepted, a lost connection takes edits as before: Convex and the
 * drafts hold them until it is back.
 *
 * The default is a connected session, for components mounted without the gate.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from "react";
import { useConvex } from "convex/react";
import { useIsRetryingAuth } from "./session-client";

interface Connection {
  /** The server accepted the session at some point since the app opened. */
  isConfirmed: boolean;
  /** The server has been out of reach long enough to say so. */
  isOffline: boolean;
}

const ConnectionContext = createContext<Connection>({ isConfirmed: true, isOffline: false });

export const useConnection = (): Connection => useContext(ConnectionContext);

/** A wait this long means the server is out of reach. */
export const SLOW_MS = 3_000;

export function ConnectionProvider({
  isConfirmed,
  children,
}: {
  isConfirmed: boolean;
  children: ReactNode;
}): ReactElement {
  const isRetrying = useIsRetryingAuth();
  const isOffline = useLasting(!useIsSocketOpen() || isRetrying || !isConfirmed);
  const connection = useMemo(() => ({ isConfirmed, isOffline }), [isConfirmed, isOffline]);
  return <ConnectionContext.Provider value={connection}>{children}</ConnectionContext.Provider>;
}

function useIsSocketOpen(): boolean {
  const client = useConvex();
  const subscribe = useCallback((onChange: () => void) => client.subscribeToConnectionState(onChange), [client]);
  return useSyncExternalStore(subscribe, () => client.connectionState().isWebSocketConnected);
}

/** True once `isDown` has lasted. The browser's own word is no help: it says online with the server out of reach. */
function useLasting(isDown: boolean): boolean {
  const [lasted, setLasted] = useState(false);
  useEffect(() => {
    if (!isDown) return;
    const timer = setTimeout(() => setLasted(true), SLOW_MS);
    return () => {
      clearTimeout(timer);
      setLasted(false);
    };
  }, [isDown]);
  return isDown && lasted;
}

const EditLockContext = createContext(false);

/** Locks the edits inside while `on`, as for values the server has not confirmed yet. */
export function EditLock({ on, children }: { on: boolean; children: ReactNode }): ReactElement {
  const outer = useContext(EditLockContext);
  return <EditLockContext.Provider value={outer || on}>{children}</EditLockContext.Provider>;
}

export const LOCKED_HINT = "연결되면 할 수 있습니다";

export interface EditLockProps {
  disabled?: true;
  title?: string;
  "data-locked"?: "";
}

/**
 * Props for a control that edits, spread after its own. They look locked only
 * once offline: a normal start unlocks before anyone could press.
 */
export function useEditLock(): EditLockProps {
  const { isConfirmed, isOffline } = useConnection();
  const isLocked = useContext(EditLockContext) || !isConfirmed;
  if (!isLocked) return {};
  return { disabled: true, title: LOCKED_HINT, ...(isOffline && { "data-locked": "" }) };
}
