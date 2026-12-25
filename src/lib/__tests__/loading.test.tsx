import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Bar, Loading, LoadingStatus, Spinner } from "~/components/layout/loading.tsx";

const heard = () => screen.getByRole("status").textContent;
const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));

/** The app with `places` waiting. */
const app = (...places: string[]) => (
  <>
    <LoadingStatus />
    {places.map((place) =>
      place === "spinner" ? (
        <Spinner key={place} />
      ) : (
        <Loading key={place}>
          <Bar />
        </Loading>
      ),
    )}
  </>
);

describe("<LoadingStatus />", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    // Long after whatever waited in the test before.
    vi.advanceTimersByTime(10_000);
  });
  afterEach(() => {
    cleanup();
    vi.advanceTimersByTime(10_000);
    vi.useRealTimers();
  });

  /** The first wait of all counts from the page's opening, so it is had out first. */
  const start = () => {
    const view = render(app("before"));
    view.rerender(app());
    pass(1000);
    return view;
  };

  it("says nothing of a wait shorter than 0.2 seconds", () => {
    const { rerender } = start();
    rerender(app("list"));
    pass(150);
    rerender(app());
    pass(1000);
    expect(heard()).toBe("");
  });

  it("speaks for all the places at once, until the last is gone", () => {
    const { rerender } = start();
    rerender(app("list", "sidebar", "spinner"));
    pass(200);
    expect(heard()).toBe("불러오는 중");
    rerender(app("sidebar"));
    pass(1000);
    expect(heard()).toBe("불러오는 중");
    rerender(app());
    pass(100);
    expect(heard()).toBe("");
  });

  it("takes places that wait one after another for one wait", () => {
    const { rerender } = start();
    rerender(app("session"));
    pass(150);
    rerender(app("screen"));
    pass(50);
    expect(heard()).toBe("불러오는 중");

    const said: string[] = [];
    const observer = new MutationObserver(() => said.push(heard()!));
    observer.observe(screen.getByRole("status"), { childList: true, characterData: true, subtree: true });
    rerender(app());
    pass(50);
    rerender(app("rows"));
    pass(1000);
    observer.disconnect();
    expect(heard()).toBe("불러오는 중");
    expect(said).toEqual([]);
  });
});
