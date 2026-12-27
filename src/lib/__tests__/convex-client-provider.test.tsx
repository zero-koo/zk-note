/**
 * Tests for ConvexClientProvider.
 *
 * Covers:
 *  - Error path: missing VITE_CONVEX_URL renders a visible diagnostic
 *    (the app must not die silently — issue #1 AC #5).
 *  - Happy path: with a URL configured, children render inside a
 *    ConvexProvider and can reach the client via useConvex().
 *  - Only a browser has a second copy of the login (ADR-0058).
 *
 * Same strategy as the platform tests: vi.resetModules() before each test so
 * the module-level client singleton is cleared, vi.stubEnv() to control the
 * deployment URL, then dynamic-import the module under test.
 */

import "fake-indexeddb/auto";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("ConvexClientProvider", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    // globals:false disables testing-library's automatic cleanup — do it
    // explicitly so renders don't leak across tests.
    cleanup();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("renders a diagnostic naming VITE_CONVEX_URL when the deployment URL is missing", async () => {
    vi.stubEnv("VITE_CONVEX_URL", "");

    const { ConvexClientProvider } = await import("../convex.tsx");

    render(
      <ConvexClientProvider>
        <div data-testid="children">should not appear</div>
      </ConvexClientProvider>,
    );

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toMatch(/VITE_CONVEX_URL/u);
    // Children must NOT be rendered — no half-alive app without a backend.
    expect(screen.queryByTestId("children")).toBeNull();
  });

  it("renders a diagnostic instead of a white screen when the URL is malformed", async () => {
    vi.stubEnv("VITE_CONVEX_URL", "not-an-absolute-url");

    const { ConvexClientProvider } = await import("../convex.tsx");

    render(
      <ConvexClientProvider>
        <div data-testid="children">should not appear</div>
      </ConvexClientProvider>,
    );

    const alert = screen.getByRole("alert");
    // The diagnostic must expose the underlying cause, not swallow it.
    expect(alert.textContent).toMatch(/not-an-absolute-url|absolute URL/iu);
    expect(screen.queryByTestId("children")).toBeNull();
  });

  it("renders children with a usable Convex client when the URL is configured", async () => {
    vi.stubEnv("VITE_CONVEX_URL", "https://test-deployment.convex.cloud");

    const { ConvexClientProvider } = await import("../convex.tsx");
    const { useConvex } = await import("convex/react");

    function Child() {
      // Throws if no ConvexProvider is mounted above.
      const client = useConvex();
      return <div data-testid="url">{client.url}</div>;
    }

    render(
      <ConvexClientProvider>
        <Child />
      </ConvexClientProvider>,
    );

    expect(screen.getByTestId("url").textContent).toBe("https://test-deployment.convex.cloud");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("makes a second copy of the login in a browser, and none in the desktop app", async () => {
    vi.stubEnv("VITE_CONVEX_URL", "https://test-deployment.convex.cloud");
    const opened = vi.spyOn(indexedDB, "open");
    const open = async () => {
      vi.resetModules();
      const { ConvexClientProvider } = await import("../convex.tsx");
      render(<ConvexClientProvider>{null}</ConvexClientProvider>);
      await new Promise((resolve) => setTimeout(resolve, 50));
    };

    vi.stubGlobal("isTauri", true);
    await open();
    expect(opened).not.toHaveBeenCalled();

    vi.unstubAllGlobals();
    await open();
    expect(opened).toHaveBeenCalledWith("zk-note-login", 1);
  });
});
