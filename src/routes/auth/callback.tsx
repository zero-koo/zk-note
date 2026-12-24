/**
 * Where Google's redirect lands (ARCHITECTURE §8.2).
 *
 * There is deliberately no token handling here. The deployment already
 * exchanged the authorization code with Google (convex/http.ts) and sent the
 * browser back with a short-lived `?code=`; `ConvexAuthProvider` redeems that
 * for the session before any route renders, and strips it from the URL. So by
 * the time this component exists, `<AuthGate>` has already decided the 사용자 is
 * signed in — this route's whole job is to not be the page they end up staring
 * at.
 *
 * The spinner below is what shows if that ordering ever breaks; the gate's own
 * loading state covers the normal case.
 */

import { createFileRoute, Navigate } from "@tanstack/react-router";
import { BootLoading } from "~/components/layout/loading";

export const Route = createFileRoute("/auth/callback")({
  component: AuthCallbackPage,
});

function AuthCallbackPage() {
  // `replace`: the callback URL must not sit in history, or Back lands the
  // 사용자 on a spent code.
  return (
    <main>
      <BootLoading />
      <Navigate to="/daily" replace />
    </main>
  );
}
