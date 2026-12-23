/**
 * Tests for <AuthGate /> — issue #4's third and fourth acceptance criteria:
 * only the signed-in 사용자's data is reachable, and a signed-out one gets a
 * login screen rather than an error screen.
 *
 * `useConvexAuth` is Convex's own hook and the boundary this component is built
 * on, so it is mocked to drive the three states.
 *
 * The assertion that matters is the negative one: `children` must be ABSENT,
 * not merely hidden. A hidden child still mounts, still calls `useQuery`, and
 * still opens the subscription that every backend function would refuse
 * (ADR-0002).
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import React from "react";
import { useConvexAuth } from "convex/react";
import { PlatformProvider } from "~/lib/platform";
import { AuthGate } from "../AuthGate";

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useConvexAuth: vi.fn(),
  useConvex: () => ({
    url: "http://127.0.0.1:1",
    connectionState: () => ({ isWebSocketConnected: true }),
    subscribeToConnectionState: () => () => {},
  }),
}));

// SignInScreen needs the auth library's actions; the button is not pressed in
// this file, so a stub is enough. Pressing it is signin-screen.test.tsx's job.
vi.mock("@convex-dev/auth/react", () => ({
  useAuthActions: () => ({ signIn: vi.fn(), signOut: vi.fn() }),
}));

const useConvexAuthMock = vi.mocked(useConvexAuth);

/**
 * The two flags the gate reads. `isRefreshing` is part of Convex's state but
 * not of this decision — a token being renewed still belongs to a signed-in
 * 사용자 — so it is fixed here rather than varied.
 */
function authState(isLoading: boolean, isAuthenticated: boolean) {
  return { isLoading, isAuthenticated, isRefreshing: false };
}

/** The child stands in for the whole app — anything that reads 사용자 data. */
function renderGate() {
  return render(
    <PlatformProvider>
      <AuthGate>
        <div data-testid="app">앱 화면</div>
      </AuthGate>
    </PlatformProvider>,
  );
}

describe("AuthGate", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("does not mount the app while the session is still being resolved", async () => {
    useConvexAuthMock.mockReturnValue(authState(true, false));

    renderGate();

    // Something visible, so a slow resolve does not look like a dead app.
    expect(await screen.findByRole("status")).toBeTruthy();
    expect(screen.queryByTestId("app")).toBeNull();
  });

  it("shows the login screen — not an error — when nobody is signed in", async () => {
    useConvexAuthMock.mockReturnValue(authState(false, false));

    renderGate();

    expect(await screen.findByRole("button", { name: /로그인/ })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the app unmounted while signed out, so no subscription opens", async () => {
    useConvexAuthMock.mockReturnValue(authState(false, false));

    renderGate();

    await screen.findByRole("button", { name: /로그인/ });
    expect(screen.queryByTestId("app")).toBeNull();
  });

  it("mounts the app once the deployment has accepted the token", async () => {
    useConvexAuthMock.mockReturnValue(authState(false, true));

    renderGate();

    expect(await screen.findByTestId("app")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /로그인/ })).toBeNull();
  });
});
