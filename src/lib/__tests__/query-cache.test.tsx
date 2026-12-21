/**
 * Tests for the session query cache (issue #30) against a fake client that
 * records which query subscriptions are open, so each case asserts what the
 * backend would see: subscribed or not.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { ConvexProvider, useQuery, type ConvexReactClient } from "convex/react";
import { makeFunctionReference } from "convex/server";
import {
  createQueryCache,
  QueryCacheProvider,
  QUERY_CACHE_IDLE_MS,
  useCachedQuery,
} from "../query-cache";

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: vi.fn(),
}));

const getNote = makeFunctionReference<"query", { noteId: string }, string>("notes:get");

function fakeClient() {
  const open = new Map<string, number>();
  let subscribes = 0;
  const client = {
    watchQuery: (_query: unknown, args: { noteId: string }) => ({
      onUpdate: () => {
        subscribes += 1;
        open.set(args.noteId, (open.get(args.noteId) ?? 0) + 1);
        let done = false;
        return () => {
          if (done) return;
          done = true;
          const n = open.get(args.noteId)! - 1;
          if (n === 0) open.delete(args.noteId);
          else open.set(args.noteId, n);
        };
      },
    }),
  };
  return {
    client: client as unknown as ConvexReactClient,
    subscribed: () => [...open.keys()].sort(),
    subscribes: () => subscribes,
  };
}

const IDLE = 1000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(useQuery).mockReturnValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("createQueryCache", () => {
  it("keeps a released query subscribed until the idle window passes", () => {
    const fake = fakeClient();
    const cache = createQueryCache(fake.client, { idleMs: IDLE, maxIdle: 10 });

    const release = cache.hold(getNote, { noteId: "a" });
    release();
    vi.advanceTimersByTime(IDLE - 1);
    expect(fake.subscribed()).toEqual(["a"]);

    vi.advanceTimersByTime(1);
    expect(fake.subscribed()).toEqual([]);
  });

  it("reuses the subscription when held again within the idle window", () => {
    const fake = fakeClient();
    const cache = createQueryCache(fake.client, { idleMs: IDLE, maxIdle: 10 });

    cache.hold(getNote, { noteId: "a" })();
    vi.advanceTimersByTime(IDLE - 1);
    const again = cache.hold(getNote, { noteId: "a" });
    vi.advanceTimersByTime(IDLE * 10);

    expect(fake.subscribes()).toBe(1);
    expect(fake.subscribed()).toEqual(["a"]);

    again();
    vi.advanceTimersByTime(IDLE);
    expect(fake.subscribed()).toEqual([]);
  });

  it("stays subscribed until every holder releases", () => {
    const fake = fakeClient();
    const cache = createQueryCache(fake.client, { idleMs: IDLE, maxIdle: 10 });

    const first = cache.hold(getNote, { noteId: "a" });
    const second = cache.hold(getNote, { noteId: "a" });
    first();
    first();
    vi.advanceTimersByTime(IDLE * 10);
    expect(fake.subscribed()).toEqual(["a"]);

    second();
    vi.advanceTimersByTime(IDLE);
    expect(fake.subscribed()).toEqual([]);
  });

  it("past the idle cap, unsubscribes the least recently idled query", () => {
    const fake = fakeClient();
    const cache = createQueryCache(fake.client, { idleMs: IDLE, maxIdle: 2 });

    const a = cache.hold(getNote, { noteId: "a" });
    const b = cache.hold(getNote, { noteId: "b" });
    const c = cache.hold(getNote, { noteId: "c" });
    b();
    a();
    // Re-holding b and idling it again makes a the oldest idle entry.
    cache.hold(getNote, { noteId: "b" })();
    expect(fake.subscribed()).toEqual(["a", "b", "c"]);

    c();
    expect(fake.subscribed()).toEqual(["b", "c"]);
  });

  it("clear() unsubscribes held and idle queries alike", () => {
    const fake = fakeClient();
    const cache = createQueryCache(fake.client, { idleMs: IDLE, maxIdle: 10 });

    cache.hold(getNote, { noteId: "a" });
    cache.hold(getNote, { noteId: "b" })();
    cache.clear();

    expect(fake.subscribed()).toEqual([]);
  });
});

function Note({ noteId }: { noteId: string | null }) {
  useCachedQuery(getNote, noteId === null ? "skip" : { noteId });
  return null;
}

describe("QueryCacheProvider + useCachedQuery", () => {
  it("holds on mount, keeps the query after unmount until idle, and drops all on provider unmount", () => {
    const fake = fakeClient();
    const view = render(
      <ConvexProvider client={fake.client}>
        <QueryCacheProvider>
          <Note noteId="a" />
        </QueryCacheProvider>
      </ConvexProvider>,
    );
    expect(fake.subscribed()).toEqual(["a"]);

    view.rerender(
      <ConvexProvider client={fake.client}>
        <QueryCacheProvider>
          <Note noteId="b" />
        </QueryCacheProvider>
      </ConvexProvider>,
    );
    expect(fake.subscribed()).toEqual(["a", "b"]);

    vi.advanceTimersByTime(QUERY_CACHE_IDLE_MS);
    expect(fake.subscribed()).toEqual(["b"]);

    view.unmount();
    expect(fake.subscribed()).toEqual([]);
  });

  it("holds nothing for a skipped query", () => {
    const fake = fakeClient();
    render(
      <ConvexProvider client={fake.client}>
        <QueryCacheProvider>
          <Note noteId={null} />
        </QueryCacheProvider>
      </ConvexProvider>,
    );
    expect(fake.subscribes()).toBe(0);
  });

  it("still reads the value through useQuery", () => {
    vi.mocked(useQuery).mockReturnValue("body");
    let seen: unknown;
    function Reader() {
      seen = useCachedQuery(getNote, { noteId: "a" });
      return null;
    }
    render(<Reader />);
    expect(seen).toBe("body");
  });
});
