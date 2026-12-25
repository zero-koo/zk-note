/**
 * What the app may do for want of the server (ADR-0026).
 *
 * The app opens on what this device kept, before the server has accepted the
 * session. Until then it subscribes to nothing (ADR-0002) and takes no edit
 * but those the outbox holds: 노트 and 태스크 made, moved and trashed, a 노트's
 * text and title, a 태스크's values, and 첨부 put in and taken out.
 * Once accepted, a lost connection takes the others too: Convex holds them
 * until it is back.
 *
 * The default is a connected session, for components mounted without the gate.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from "react";
import { useConvex } from "convex/react";
import { useIsRetryingAuth } from "./session-client";

interface Connection {
  /** The server is there to answer now. It comes and goes with every hiccup, so it is not for showing. */
  isReachable: boolean;
  /** The server accepted the session at some point since the app opened. */
  isConfirmed: boolean;
  /** The server has been out of reach long enough to say so. */
  isOffline: boolean;
}

const ConnectionContext = createContext<Connection>({ isReachable: true, isConfirmed: true, isOffline: false });

export const useConnection = (): Connection => useContext(ConnectionContext);

/** A promise for when the server is there to answer, for what must be decided no sooner: Convex takes a mutation at any time, and holds it. */
export function useUntilReachable(): () => Promise<void> {
  const { isReachable } = useConnection();
  const isReachableNow = useRef(isReachable);
  const waiting = useRef<(() => void)[]>([]);
  useEffect(() => {
    isReachableNow.current = isReachable;
    if (isReachable) for (const go of waiting.current.splice(0)) go();
  }, [isReachable]);
  return useCallback(
    () => (isReachableNow.current ? Promise.resolve() : new Promise((resolve) => waiting.current.push(resolve))),
    [],
  );
}

/** A wait this long means the server is out of reach. */
export const SLOW_MS = 3_000;

export function ConnectionProvider({ isConfirmed, children }: { isConfirmed: boolean; children: ReactNode }): ReactElement {
  const isRetrying = useIsRetryingAuth();
  const isReachable = useIsSocketOpen() && !isRetrying && isConfirmed;
  const isOffline = useLasting(!isReachable);
  const connection = useMemo(() => ({ isReachable, isConfirmed, isOffline }), [isReachable, isConfirmed, isOffline]);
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

const EditLockContext = createContext({ isOld: false, isUnmade: false });

/**
 * Locks the edits inside while `on`, as for values the server has not confirmed yet.
 *
 * @param isUnmade  They are of what the server has not made yet, so only the outbox can take any.
 */
export function EditLock({
  on,
  isUnmade = false,
  children,
}: {
  on: boolean;
  isUnmade?: boolean;
  children: ReactNode;
}): ReactElement {
  const outer = useContext(EditLockContext);
  const lock = useMemo(() => ({ isOld: outer.isOld || on, isUnmade: outer.isUnmade || isUnmade }), [outer, on, isUnmade]);
  return <EditLockContext.Provider value={lock}>{children}</EditLockContext.Provider>;
}

const LOCKED_HINT = "연결되면 할 수 있습니다";

interface EditLockProps {
  disabled?: true;
  title?: string;
  /** "waiting" looks as usual: a normal start unlocks before anyone could press. */
  "data-locked"?: "waiting" | "offline";
}

/** @param isOld  The value edited is what this device kept, where no `<EditLock>` above says so. */
export function useIsEditLocked(isOld = false): boolean {
  const { isConfirmed } = useConnection();
  return useContext(EditLockContext).isOld || !isConfirmed || isOld;
}

/** Props for a control that edits, spread after its own. */
export function useEditLock(isOld = false): EditLockProps {
  const { isUnmade } = useContext(EditLockContext);
  return useLockProps(useIsEditLocked(isOld) || isUnmade);
}

function useLockProps(isLocked: boolean): EditLockProps {
  const { isOffline } = useConnection();
  if (!isLocked) return {};
  return { disabled: true, title: LOCKED_HINT, "data-locked": isOffline ? "offline" : "waiting" };
}

/**
 * `useEditLock` for the edits the outbox holds: 노트 and 태스크 made, moved,
 * trashed and renamed, a 노트's 프로젝트, a 태스크's 상태, 기한, 상세 and 완료 조건, and 첨부 put
 * in and taken out. They are locked only while the server may be about to say
 * what is there now: an edit of an old value would be asked about for nothing.
 * Also for exporting a 노트, which then goes by what this device kept.
 */
export function useOutboxLock(isOld = false): EditLockProps {
  const { isOffline } = useConnection();
  return useLockProps(useIsEditLocked(isOld) && !isOffline);
}
