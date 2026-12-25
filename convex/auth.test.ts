/// <reference types="vite/client" />
/**
 * Harness smoke test — auth path (issue #23, reworked for ADR-0007).
 *
 * Proves the convex-test in-memory backend still exercises identity resolution
 * now that Convex Auth owns it: an unauthenticated caller gets null, and a
 * caller carrying the `<userId>|<sessionId>` subject the library issues gets
 * their own record back.
 *
 * The sign-in handshake itself is not testable here — it runs over HTTP actions
 * against Google. What this file can pin is the seam our code owns: the shape
 * of the identity, and that `currentUser` reads it through convex/owner.ts.
 * The deeper cases live in owner.test.ts, which is where the module is.
 */
import { convexTest } from "convex-test";
import { describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api.js";
import { identityOf, seedNote } from "./fixtures.test.ts";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.ts");
const authSource = (
  import.meta.glob("./auth.ts", {
    query: "?raw",
    import: "default",
    eager: true,
  }) as Record<string, string>
)["./auth.ts"];

describe("auth", () => {
  it("currentUser returns null for an unauthenticated caller", async () => {
    const t = convexTest(schema, modules);

    expect(await t.query(api.auth.currentUser, {})).toBeNull();
  });

  it("currentUser returns the signed-in 사용자's record", async () => {
    const t = convexTest(schema, modules);
    // Stands in for what Convex Auth writes on first sign-in: it creates the
    // users row from the Google profile, then issues a token naming that row.
    const me = await t.run(
      async (ctx) =>
        await ctx.db.insert("users", {
          name: "Zero Koo",
          email: "zero@example.com",
        }),
    );

    const record = await t.withIdentity(identityOf(me)).query(api.auth.currentUser, {});

    expect(record).toMatchObject({
      name: "Zero Koo",
      email: "zero@example.com",
    });
  });

  // GHSA-579h-4cfp-fh53: `signIn` is public, and the library used to delete
  // whatever document the session half of a refused refresh token named.
  it("signIn leaves a 노트 alone when its id is passed as a refresh token", async () => {
    const t = convexTest(schema, modules);
    const owner = await t.run(async (ctx) => await ctx.db.insert("users", {}));
    const noteId = await seedNote(t, owner);

    const result = await t.action(api.auth.signIn, {
      refreshToken: `${noteId}|${noteId}`,
    });

    expect(result.tokens).toBeNull();
    expect(await t.run(async (ctx) => await ctx.db.get(noteId))).not.toBeNull();
  });
  // The browser tests sign in with a local backend's admin key (e2e/sign-in.ts).
  // A provider made for tests would be a way in on every deployment.
  it("signs in through Google alone", async () => {
    const t = convexTest(schema, modules);

    await expect(t.action(api.auth.signIn, { provider: "e2e" })).rejects.toThrow(/available providers are `google`\.$/u);
    // The list is a literal, so no variable of a deployment can add to it.
    expect(authSource).toContain("providers: [Google],");
  });

  // Asking for more there would show everyone who signs in another consent screen, and needs Google's review (ADR-0049).
  it("asks Google for no calendars, with the client of its own", async () => {
    // auth.ts reads its client as it loads.
    vi.resetModules();
    const t = convexTest(schema, modules);
    vi.stubEnv("SITE_URL", "https://app.example");
    vi.stubEnv("CONVEX_SITE_URL", "https://backend.example");
    vi.stubEnv("AUTH_GOOGLE_ID", "login-client");
    vi.stubEnv("AUTH_GOOGLE_SECRET", "login-secret");
    vi.stubEnv("GOOGLE_CALENDAR_CLIENT_ID", "calendar-client");
    vi.stubEnv("GOOGLE_CALENDAR_CLIENT_SECRET", "calendar-secret");
    vi.stubGlobal("fetch", async () =>
      Response.json({
        issuer: "https://accounts.google.com",
        authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
        token_endpoint: "https://oauth2.googleapis.com/token",
        userinfo_endpoint: "https://openidconnect.googleapis.com/v1/userinfo",
        jwks_uri: "https://www.googleapis.com/oauth2/v3/certs",
      }),
    );
    try {
      const { redirect } = await t.action(api.auth.signIn, { provider: "google" });
      const start = new URL(redirect!);
      const response = await t.fetch(start.pathname + start.search, { method: "GET", redirect: "manual" });
      const google = new URL(response.headers.get("Location")!);

      expect(google.searchParams.get("client_id")).toBe("login-client");
      expect(google.searchParams.get("scope")).toBe("openid profile email");
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });
});
