/**
 * The screen a signed-out 사용자 sees. One button, one provider.
 *
 * This is the only place in the app that starts an OAuth flow, and it is
 * written once for both platforms: the two things that differ (who opens the
 * browser, where `?code=` is picked up) are behind
 * `platform.startOAuthFlow()`. ADR-0004 found those to be the only two, so
 * issue #5 should be able to land by filling in the Tauri adapter rather than
 * by editing this file.
 */

import { useState, type ReactElement } from "react";
import { useAuthActions } from "@convex-dev/auth/react";
import { usePlatform } from "~/lib/platform";

/**
 * Where the deployment sends the 사용자 after Google is done with them.
 *
 * Relative on purpose: Convex Auth's default redirect callback resolves a
 * leading-slash path against the deployment's `SITE_URL`, so this works
 * unchanged across local dev and any deployed origin, and it cannot be talked
 * into pointing off-site.
 */
const RETURN_TO = "/auth/callback";

export function SignInScreen(): ReactElement {
  const { signIn } = useAuthActions();
  const platform = usePlatform();
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSignIn(): Promise<void> {
    setError(null);
    setSigningIn(true);
    try {
      const { redirect } = await signIn("google", { redirectTo: RETURN_TO });

      // No redirect means the session came back without a round trip through
      // Google; there is nothing for a platform to carry.
      if (redirect === undefined) return;

      const code = await platform.startOAuthFlow(redirect);

      // Web answers null: the tab is already on its way to Google and the code
      // returns through the URL. A code here means the platform fetched it
      // out-of-band (desktop loopback, issue #5) and we finish the exchange.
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
      // Never leave the button spinning with no explanation — a failed sign-in
      // that looks like a hang is indistinguishable from a dead app.
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSigningIn(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-[420px] flex-col justify-center gap-6 p-8">
      <div>
        <h1 className="text-2xl font-bold">ZK-Note</h1>
        <p className="text-muted">
          노트와 태스크가 한 곳에서 맞물리는 개인용 마크다운 노트.
        </p>
      </div>

      <button
        type="button"
        onClick={() => void handleSignIn()}
        disabled={signingIn}
        className="rounded border px-4 py-2 font-medium"
      >
        {signingIn ? "Google 로 이동하는 중…" : "Google 계정으로 로그인"}
      </button>

      {error !== null && (
        <div role="alert" className="text-danger">
          로그인하지 못했습니다: {error}
        </div>
      )}
    </main>
  );
}
