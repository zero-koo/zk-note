/**
 * The screen a signed-out 사용자 sees. One button, one provider.
 *
 * This is the only place in the app that starts an OAuth flow, and it is
 * written once for both platforms: the two things that differ (where the
 * browser comes back to, who picks up `?code=` there) are behind
 * `platform.beginOAuthFlow()`. ADR-0004 found those to be the only two.
 *
 * Issue #5 did have to touch this file once, to split that call in two: on
 * desktop the return address is a loopback port that only exists after a
 * listener is opened, and `signIn` needs it up front (ADR-0009).
 */

import { useAuthActions } from "@convex-dev/auth/react";
import { type ReactElement, useEffect, useRef, useState } from "react";
import { InstallButton } from "~/components/install/InstallButton.tsx";
import { FOCUS_RING } from "~/components/layout/ui.ts";
import { usePlatform } from "~/lib/platform/index.tsx";
import { OAuthCancelledError, type OAuthFlow } from "~/lib/platform/types.ts";
import { hasShared } from "~/lib/shared.ts";

export function SignInScreen(): ReactElement {
  const { signIn } = useAuthActions();
  const platform = usePlatform();
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const flowRef = useRef<OAuthFlow | null>(null);
  const [isSharedWaiting, setIsSharedWaiting] = useState(false);
  useEffect(() => {
    void hasShared().then(setIsSharedWaiting, (sharedError: unknown) =>
      console.error("공유한 글이 있는지 보지 못했습니다:", sharedError),
    );
  }, []);

  async function handleSignIn(): Promise<void> {
    setError(null);
    setSigningIn(true);
    let flow: OAuthFlow | null = null;
    try {
      flow = await platform.beginOAuthFlow();
      flowRef.current = flow;

      const { redirect } = await signIn("google", {
        redirectTo: flow.redirectTo,
      });

      // No redirect means the session came back without a round trip through
      // Google; there is nothing for a platform to carry.
      if (redirect === undefined) {
        return;
      }

      const code = await flow.finish(redirect);

      // Web answers null: the tab is already on its way to Google and the code
      // returns through the URL. A code here means the platform fetched it
      // out-of-band (desktop loopback) and we finish the exchange.
      //
      // The provider argument really must be absent for that second call —
      // @convex-dev/auth 0.0.95 only treats `params.code` as a code to redeem
      // when no provider is named, and otherwise starts a whole new flow. The
      // published type says `provider: string`, hence the cast; it is a gap in
      // the library's types, not a shortcut around ours.
      if (code !== null) {
        await signIn(undefined as unknown as string, { code });
      }
    } catch (err) {
      // Cancelling is the user's own choice, not something to report back.
      if (err instanceof OAuthCancelledError) {
        return;
      }
      // Never leave the button spinning with no explanation — a failed sign-in
      // that looks like a hang is indistinguishable from a dead app.
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      // Releases the desktop listener on every exit that did not use it
      // (signIn threw, no redirect was needed); a no-op once it settled.
      flow?.cancel();
      if (flowRef.current === flow) {
        flowRef.current = null;
      }
      setSigningIn(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-[420px] flex-col justify-center gap-6 p-8">
      <div>
        <h1 className="text-2xl font-bold">ZK-Note</h1>
        <p className="text-muted">노트와 태스크가 한 곳에서 맞물리는 개인용 마크다운 노트.</p>
      </div>

      {isSharedWaiting ? <p role="status">공유한 글을 이 기기에 두었습니다. 로그인하면 이어서 적을 수 있습니다.</p> : null}

      <button
        type="button"
        onClick={() => void handleSignIn()}
        disabled={signingIn}
        className="rounded border px-4 py-2 font-medium pointer-coarse:min-h-[44px]"
      >
        {signingIn ? "브라우저에서 로그인을 마쳐 주세요…" : "Google 계정으로 로그인"}
      </button>

      {signingIn ? (
        // The desktop flow waits on another app (the system browser) for as
        // long as the user takes there. Without a way out, closing that tab
        // would leave this screen stuck until the listener times out.
        <button
          type="button"
          onClick={() => flowRef.current?.cancel()}
          className="text-sm text-muted underline pointer-coarse:min-h-[44px]"
        >
          취소
        </button>
      ) : null}

      <InstallButton
        className={`flex min-h-[44px] items-center justify-center gap-2 self-center rounded px-4 text-sm text-muted underline hover:text-foreground ${FOCUS_RING}`}
      />

      {error !== null && (
        <div role="alert" className="text-danger">
          로그인하지 못했습니다: {error}
        </div>
      )}
    </main>
  );
}
