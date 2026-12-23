/**
 * The 인증 gate — nothing that reads the 사용자's data is mounted until there
 * is a 사용자.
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

import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { useConvexAuth } from "convex/react";
import { BUTTON } from "~/components/layout/ui";
import { QueryCacheProvider } from "~/lib/query-cache";
import { useIsRetryingAuth } from "~/lib/session-client";
import { useSignOut } from "~/lib/sign-out";
import { SignInScreen } from "./SignInScreen";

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
  const isRetrying = useIsRetryingAuth();

  if (isLoading) {
    // Restoring a stored session, or redeeming the `?code=` the OAuth redirect
    // just left in the URL. Says so out loud for the same reason
    // PlatformProvider's fallback does: a blank screen is indistinguishable
    // from a dead app.
    return <CheckingSession />;
  }

  if (!isAuthenticated) {
    return <SignInScreen />;
  }

  // Here, so that logout always drops what the cache holds: the next 사용자
  // must not be shown it (ADR-0025).
  return (
    <>
      <QueryCacheProvider>{children}</QueryCacheProvider>
      {isRetrying && (
        <div
          role="status"
          className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-lg border border-border-strong bg-surface px-3 py-2 text-[13px] text-muted shadow-popover"
        >
          서버에 다시 연결하는 중…
        </div>
      )}
    </>
  );
}

/** A wait this long means the server is out of reach. */
const SLOW_MS = 3_000;

/** There is no account menu before the app opens, so a long wait shows the way out here. */
function CheckingSession(): ReactElement {
  const [isSlow, setIsSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setIsSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="flex flex-col items-start gap-3 p-4 text-muted">
      <p role="status">
        {isSlow ? "서버의 답이 늦어지고 있습니다. 계속 연결하는 중…" : "로그인 상태를 확인하는 중…"}
      </p>
      {isSlow && <SignOutButton />}
    </div>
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
