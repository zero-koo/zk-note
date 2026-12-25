// convex/auth.ts
//
// DECISION MADE — Convex Auth (`@convex-dev/auth`), formerly "Option B".
// See docs/adr/0007-convex-auth-owns-the-session.md for why, and for what was
// given up. The short version: Option A (raw `getUserIdentity()` + a custom
// `users` table keyed by the Google `sub`) had no answer for keeping a browser
// session alive — Google hands a browser a one-hour ID token and no way to
// renew it — and building one meant rebuilding this library inside the repo.
//
// What that decision put here:
//   - Google is registered as a **Web application** client, and its redirect URI
//     is `https://<deployment>.convex.site/api/auth/callback/google`. The whole
//     code-for-token exchange happens inside the deployment (see ./http.ts);
//     no client secret ever reaches the app.
//   - The deployment needs AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET, plus the
//     JWT_PRIVATE_KEY / JWKS / SITE_URL that `npx @convex-dev/auth` writes.
//     Setup steps live in docs/ARCHITECTURE.md §8.
//
// REDIRECT WHITELIST — `callbacks.redirect` (issue #5, ADR-0004).
// The desktop build comes back through `http://127.0.0.1:<port>/callback`, and
// the library's default accepts only URLs under SITE_URL, so it is overridden
// below. The override is an open-redirect surface — the authorization code is
// appended to whatever it returns — so the rules live in ./authRedirect as a
// whitelist (the library default, plus that exact loopback shape) with the
// tests that pin it beside them. Loosen it there, never inline here.
//
// ─────────────────────────────────────────────────────────────────────────
// FUNCTIONS DECLARED HERE THAT SKIP THE 소유자 WRAPPER (ADR-0002).
//
// Every backend function that touches a 노트·태스크·폴더·첨부 is declared with
// `ownerQuery` / `ownerMutation` from ./owner, so the owner is resolved before
// the handler body runs. This file is the documented exception, and it now
// holds two kinds of exception:
//
//   currentUser  — must answer "nobody" instead of throwing when logged out.
//                  The UI gates subscriptions on this answer, so a rejection
//                  here would break the gate that keeps every wrapped function
//                  from being called unauthenticated in the first place.
//                  It does NOT read the identity itself: it asks ./owner, so
//                  identity resolution stays in one module.
//
//   the convexAuth exports below — `signIn`, `signOut`, `store`,
//                  `isAuthenticated` are public functions the library declares.
//                  They run *before* a 사용자 can exist (signing in is what
//                  creates the record owner resolution reads), and they touch
//                  only the auth tables, never an owned document. Because the
//                  library declares them, they carry no `_generated/server`
//                  import for owner.test.ts's audit to see — so that audit
//                  names this file's `convexAuth` import explicitly instead.
//
// `upsertUser` is GONE. Convex Auth creates the `users` record during sign-in,
// server-side, which is what the old stub's own comment said the real thing
// should do. Adding a public mutation back that writes the 사용자 record is a
// change to ADR-0002 and ADR-0007, not a local decision.
// ─────────────────────────────────────────────────────────────────────────

import Google from "@auth/core/providers/google";
import { convexAuth } from "@convex-dev/auth/server";
import { query } from "./_generated/server.js";
import { resolveRedirect } from "./authRedirect.ts";
import { currentOwner } from "./owner.ts";

export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  providers: [Google],
  callbacks: {
    async redirect({ redirectTo }) {
      const siteUrl = process.env.SITE_URL;
      if (siteUrl === undefined) {
        throw new Error("Missing environment variable `SITE_URL`");
      }
      return resolveRedirect(redirectTo, siteUrl);
    },
  },
});

/**
 * Returns the signed-in 사용자's record, or null when nobody is signed in.
 *
 * WRAPPER EXCEPTION (ADR-0002): deliberately declared with the raw `query`.
 * Returning null on logout is the point — the UI gate depends on it.
 */
export const currentUser = query({
  args: {},
  handler: async (ctx) => await currentOwner(ctx),
});
