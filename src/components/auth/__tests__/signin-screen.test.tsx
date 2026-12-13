/**
 * Tests for <SignInScreen /> — the one place that starts an OAuth flow.
 *
 * What is worth pinning here is not the markup but the handoff: this component
 * has to work unchanged on both platforms, with everything that differs behind
 * `platform.beginOAuthFlow()` (ADR-0004, ADR-0007, ADR-0009). So the platform
 * adapter is a stub whose flow is varied to play each platform in turn.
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
import {
  OAuthCancelledError,
  type OAuthFlow,
  type PlatformAdapter,
} from "~/lib/platform";
import { SignInScreen } from "../SignInScreen";

const signIn = vi.fn();
const beginOAuthFlow = vi.fn();
const finish = vi.fn();
const cancel = vi.fn();

vi.mock("@convex-dev/auth/react", () => ({
  useAuthActions: () => ({ signIn, signOut: vi.fn() }),
}));

vi.mock("~/lib/platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/lib/platform")>()),
  usePlatform: (): PlatformAdapter =>
    ({ kind: "web", beginOAuthFlow }) as unknown as PlatformAdapter,
}));

const AUTH_URL = new URL("https://accounts.google.com/o/oauth2/v2/auth?x=1");

function flowReturningTo(redirectTo: string): OAuthFlow {
  return { redirectTo, finish, cancel };
}

async function clickSignIn() {
  render(<SignInScreen />);
  // The handler is async and settles state after several awaits, so the click
  // is wrapped rather than fired bare — otherwise assertions read the render
  // before the flow finished.
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /로그인/ }));
  });
}

describe("SignInScreen", () => {
  beforeEach(() => {
    signIn.mockReset();
    finish.mockReset();
    cancel.mockReset();
    beginOAuthFlow.mockReset();
    beginOAuthFlow.mockResolvedValue(flowReturningTo("/auth/callback"));
  });

  afterEach(() => {
    cleanup();
  });

  it("asks Google for a sign-in that returns where the platform says", async () => {
    beginOAuthFlow.mockResolvedValue(
      flowReturningTo("http://127.0.0.1:51004/callback"),
    );
    signIn.mockResolvedValue({ signingIn: false, redirect: AUTH_URL });
    finish.mockResolvedValue("c");

    await clickSignIn();

    expect(signIn).toHaveBeenNthCalledWith(1, "google", {
      redirectTo: "http://127.0.0.1:51004/callback",
    });
  });

  it("hands the authorization URL to the platform", async () => {
    signIn.mockResolvedValue({ signingIn: false, redirect: AUTH_URL });
    finish.mockResolvedValue(null);

    await clickSignIn();

    expect(finish).toHaveBeenCalledWith(AUTH_URL);
  });

  // Web: the tab is already navigating and the provider redeems `?code=` on the
  // next load. A second signIn here would race that.
  it("stops there when the platform says the browser is carrying the flow", async () => {
    signIn.mockResolvedValue({ signingIn: false, redirect: AUTH_URL });
    finish.mockResolvedValue(null);

    await clickSignIn();

    expect(signIn).toHaveBeenCalledTimes(1);
  });

  // Desktop: the adapter fetched the code out-of-band, so this component
  // finishes the exchange. The provider argument must be absent —
  // @convex-dev/auth only redeems `params.code` when no provider is named, and
  // would otherwise start a second flow (ADR-0007).
  it("redeems a code the platform fetched out-of-band", async () => {
    signIn.mockResolvedValue({ signingIn: false, redirect: AUTH_URL });
    finish.mockResolvedValue("the-code");

    await clickSignIn();

    expect(signIn).toHaveBeenCalledTimes(2);
    expect(signIn).toHaveBeenLastCalledWith(undefined, { code: "the-code" });
  });

  it("does not involve the browser when no round trip is needed", async () => {
    signIn.mockResolvedValue({ signingIn: true });

    await clickSignIn();

    expect(finish).not.toHaveBeenCalled();
  });

  // The desktop flow holds a port open; every exit has to give it back.
  it("releases the flow when signIn fails before the browser is involved", async () => {
    signIn.mockRejectedValue(new Error("Invalid `redirectTo`"));

    await clickSignIn();

    expect(finish).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalled();
  });

  // A sign-in that fails silently is indistinguishable from a hung app.
  it("surfaces a failure instead of leaving the button spinning", async () => {
    signIn.mockResolvedValue({ signingIn: false, redirect: AUTH_URL });
    finish.mockRejectedValue(new Error("loopback listener timed out"));

    await clickSignIn();

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toMatch(
        /loopback listener timed out/,
      );
    });
    expect(
      screen.getByRole("button", { name: /로그인/ }).hasAttribute("disabled"),
    ).toBe(false);
  });

  // While the system browser has the user, the app must offer a way out.
  it("can be cancelled while waiting on the browser, without an error", async () => {
    signIn.mockResolvedValue({ signingIn: false, redirect: AUTH_URL });
    let rejectFinish!: (err: Error) => void;
    finish.mockReturnValue(
      new Promise((_, reject) => {
        rejectFinish = reject;
      }),
    );
    cancel.mockImplementation(() => rejectFinish(new OAuthCancelledError()));

    await clickSignIn();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "취소" }));
    });

    expect(cancel).toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.getByRole("button", { name: /로그인/ }).hasAttribute("disabled"),
    ).toBe(false);
    expect(screen.queryByRole("button", { name: "취소" })).toBeNull();
  });
});
