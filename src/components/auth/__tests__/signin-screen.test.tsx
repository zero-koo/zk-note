/**
 * Tests for <SignInScreen /> — the one place that starts an OAuth flow.
 *
 * What is worth pinning here is not the markup but the handoff: this component
 * has to work unchanged on both platforms, with everything that differs behind
 * `platform.startOAuthFlow()` (ADR-0004, ADR-0007). So the platform adapter is
 * a stub whose answer is varied to play each platform in turn — including the
 * desktop one that does not exist yet (issue #5), which is the point of testing
 * it: it is how we find out today whether the seam actually fits.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  waitFor,
  fireEvent,
  act,
} from "@testing-library/react";
import React from "react";
import type { PlatformAdapter } from "~/lib/platform";
import { SignInScreen } from "../SignInScreen";

const signIn = vi.fn();
const startOAuthFlow = vi.fn();

vi.mock("@convex-dev/auth/react", () => ({
  useAuthActions: () => ({ signIn, signOut: vi.fn() }),
}));

vi.mock("~/lib/platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/lib/platform")>()),
  usePlatform: (): PlatformAdapter =>
    ({ kind: "web", startOAuthFlow }) as unknown as PlatformAdapter,
}));

const AUTH_URL = new URL("https://accounts.google.com/o/oauth2/v2/auth?x=1");

async function clickSignIn() {
  render(<SignInScreen />);
  // The handler is async and settles state after two awaits, so the click is
  // wrapped rather than fired bare — otherwise assertions read the render
  // before the flow finished.
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /로그인/ }));
  });
}

describe("SignInScreen", () => {
  beforeEach(() => {
    signIn.mockReset();
    startOAuthFlow.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it("asks Google for a sign-in and comes back to the callback route", async () => {
    signIn.mockResolvedValue({ signingIn: false, redirect: AUTH_URL });
    startOAuthFlow.mockResolvedValue(null);

    await clickSignIn();

    expect(signIn).toHaveBeenCalledWith("google", {
      redirectTo: "/auth/callback",
    });
  });

  it("hands the authorization URL to the platform", async () => {
    signIn.mockResolvedValue({ signingIn: false, redirect: AUTH_URL });
    startOAuthFlow.mockResolvedValue(null);

    await clickSignIn();

    expect(startOAuthFlow).toHaveBeenCalledWith(AUTH_URL);
  });

  // Web: the tab is already navigating and the provider redeems `?code=` on the
  // next load. A second signIn here would race that.
  it("stops there when the platform says the browser is carrying the flow", async () => {
    signIn.mockResolvedValue({ signingIn: false, redirect: AUTH_URL });
    startOAuthFlow.mockResolvedValue(null);

    await clickSignIn();

    expect(signIn).toHaveBeenCalledTimes(1);
  });

  // Desktop-shaped (issue #5): the adapter fetched the code out-of-band, so
  // this component finishes the exchange. The provider argument must be absent
  // — @convex-dev/auth only redeems `params.code` when no provider is named,
  // and would otherwise start a second flow.
  it("redeems a code the platform fetched out-of-band", async () => {
    signIn.mockResolvedValue({ signingIn: false, redirect: AUTH_URL });
    startOAuthFlow.mockResolvedValue("the-code");

    await clickSignIn();

    expect(signIn).toHaveBeenCalledTimes(2);
    expect(signIn).toHaveBeenLastCalledWith(undefined, { code: "the-code" });
  });

  it("does not involve the platform when no round trip is needed", async () => {
    signIn.mockResolvedValue({ signingIn: true });

    await clickSignIn();

    expect(startOAuthFlow).not.toHaveBeenCalled();
  });

  // A sign-in that fails silently is indistinguishable from a hung app, and the
  // desktop adapter's refusal arrives exactly this way today.
  it("surfaces a failure instead of leaving the button spinning", async () => {
    signIn.mockResolvedValue({ signingIn: false, redirect: AUTH_URL });
    startOAuthFlow.mockRejectedValue(new Error("loopback listener missing"));

    await clickSignIn();

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toMatch(
        /loopback listener missing/,
      );
    });
    expect(
      screen.getByRole("button", { name: /로그인/ }).hasAttribute("disabled"),
    ).toBe(false);
  });
});
