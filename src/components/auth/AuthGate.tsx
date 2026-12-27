/**
 * The 인증 gate — nothing that reads the 사용자's data is mounted until there
 * is a 사용자.
 *
 * A session this device holds a token for, and has kept a 사용자 of, opens at
 * once on what was kept, read-only (ADR-0026). `children` then mount before
 * the server has accepted the token, but subscribe to nothing until it has
 * (query-cache.tsx), and stay mounted as it does.
 *
 * This is what ADR-0002 leans on. Every backend function except
 * `auth.currentUser` refuses an unresolved 소유자, so a subscription opened
 * while signed out is not a harmless no-op: it is an error screen where a
 * login screen belongs. Keeping `children` unmounted is what makes the refusal
 * unreachable in normal use rather than something the UI has to catch.
 *
 * WHY THIS IS NOT SHARED WITH THE OTHER TWO BOOT GATES (ADR-0008):
 * `ConvexClientProvider` and `PlatformProvider` share a module-level singleton,
 * an async resolve, and a hand-rolled error screen. This has none of them — the
 * states below are read straight from Convex's client, and being signed out is
 * a normal state with its own screen rather than a failure. The
 * resemblance is "blocks children" and nothing under it, which is why the third
 * gate arriving did not turn into the extraction ADR-0005 anticipated.
 */

import { useConvex, useConvexAuth } from "convex/react";
import { type ReactElement, type ReactNode, useEffect, useMemo, useReducer, useState } from "react";
import { ConnectionNotice } from "~/components/layout/ConnectionNotice.tsx";
import { BootLoading } from "~/components/layout/loading.tsx";
import { BUTTON } from "~/components/layout/ui.ts";
import { AttachmentFilesContext, KEEPS_NOTHING } from "~/lib/attachment-files.ts";
import { storedSession } from "~/lib/auth-tokens.ts";
import { cacheKey } from "~/lib/cache-key.ts";
import { ConnectionProvider, SLOW_MS } from "~/lib/connection.tsx";
import { type Device, openDevice, wipeDevice } from "~/lib/device.ts";
import { stopPushes } from "~/lib/due-reminder.ts";
import { QueryCacheProvider } from "~/lib/query-cache.tsx";
import { forgetLastUser, useSignOut } from "~/lib/sign-out.ts";
import { api } from "../../../convex/_generated/api.js";
import { SignInScreen } from "./SignInScreen.tsx";

interface AuthGateProps {
  children: ReactNode;
}

export function AuthGate({ children }: AuthGateProps): ReactElement {
  // `convex/react`'s state, not the auth library's: this one only turns true
  // once the deployment has accepted the token. Holding a token the backend
  // has not acknowledged is exactly the window in which a subscription would
  // be refused, so it is the wrong moment to mount `children`.
  //
  // Written as early returns rather than with <Authenticated>/<Unauthenticated>
  // because the sibling-component form renders all three branches and leaves
  // the choice to context — here the point is that the other branches do not
  // exist, and a single code path is the honest way to say so.
  const { isLoading, isAuthenticated } = useConvexAuth();
  const device = useDevice(isLoading, isAuthenticated);

  if (!(isAuthenticated || isLoading)) {
    return <SignedOut />;
  }

  if (!(isAuthenticated || device?.results.get(CURRENT_USER))) {
    // Restoring a stored session, or redeeming the `?code=` the OAuth redirect
    // just left in the URL.
    return <CheckingSession />;
  }

  // Here, so that logout always drops what the cache holds: the next 사용자
  // must not be shown it (ADR-0025).
  return (
    <ConnectionProvider isConfirmed={isAuthenticated}>
      <QueryCacheProvider device={device?.results} tasks={device?.tasks}>
        <AttachmentFilesContext value={device?.files ?? KEEPS_NOTHING}>
          <div className="flex h-full flex-col">
            <ConnectionNotice />
            {children}
          </div>
        </AttachmentFilesContext>
      </QueryCacheProvider>
    </ConnectionProvider>
  );
}

const CURRENT_USER = cacheKey(api.auth.currentUser, {});

/** What this device kept of the session it holds a token for, or null while there is neither. */
function useDevice(isLoading: boolean, isAuthenticated: boolean): Device | null {
  const { url } = useConvex();
  // The code the page opened with is for a new session, whoever the stored token is for.
  const [isRedeeming] = useState(() => new URLSearchParams(globalThis.location.search).has("code"));
  const session = isAuthenticated || (isLoading && !isRedeeming) ? storedSession(url) : null;
  const device = useMemo(() => (session === null ? null : openDevice(session)), [session]);
  const [, showOpened] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    void device?.results.ready.then(showOpened);
  }, [device]);
  return device;
}

/**
 * The session is over, or there was none: what this device kept of one goes
 * with it, but for what its 사용자 wrote and has not sent.
 */
function SignedOut(): ReactElement {
  useEffect(() => {
    forgetLastUser();
    void wipeDevice();
    void stopPushes();
  }, []);
  return <SignInScreen />;
}

/** There is no account menu before the app opens, so a long wait shows the way out here. */
function CheckingSession(): ReactElement {
  const [isSlow, setIsSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setIsSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <BootLoading>
      {isSlow ? (
        <>
          <p role="status">서버의 답이 늦어지고 있습니다. 계속 연결하는 중…</p>
          <SignOutButton />
        </>
      ) : null}
    </BootLoading>
  );
}

function SignOutButton(): ReactElement {
  const signOut = useSignOut();
  return (
    <button type="button" onClick={() => void signOut()} className={BUTTON}>
      로그아웃
    </button>
  );
}
