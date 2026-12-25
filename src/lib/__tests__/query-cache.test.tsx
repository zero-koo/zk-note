/**
 * Tests for the session query cache (issue #30) against a fake client that
 * records which query subscriptions are open, so each case asserts what the
 * backend would see: subscribed or not.
 */

import { cleanup, render } from "@testing-library/react";
import { ConvexProvider, type ConvexReactClient, useQuery as useConvexQuery } from "convex/react";
import { makeFunctionReference } from "convex/server";
import type { Value } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryCacheStorage } from "~/test-cache-storage.ts";
import { api } from "../../../convex/_generated/api.js";
import { cacheKey } from "../cache-key.ts";
import { ConnectionProvider } from "../connection.tsx";
import { createDeviceCache } from "../device-cache.ts";
import {
  createQueryCache,
  type KeptResults,
  type Overlay,
  OverlayContext,
  QUERY_CACHE_IDLE_MS,
  QueryCacheProvider,
  useForget,
  useKept,
  useQuery,
  useQueryResult,
  useSearchQuery,
  useStandIn,
  useUncachedQuery,
} from "../query-cache.tsx";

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
          if (done) {
            return;
          }
          done = true;
          const n = open.get(args.noteId)! - 1;
          if (n === 0) {
            open.delete(args.noteId);
          } else {
            open.set(args.noteId, n);
          }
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
  vi.mocked(useConvexQuery).mockReturnValue(undefined);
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
  useQuery(getNote, noteId === null ? "skip" : { noteId });
  return null;
}

describe("QueryCacheProvider + useQuery", () => {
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

  it("holds nothing for an uncached query", () => {
    const fake = fakeClient();
    function Typed() {
      useUncachedQuery(getNote, { noteId: "a" });
      return null;
    }
    render(
      <ConvexProvider client={fake.client}>
        <QueryCacheProvider>
          <Typed />
        </QueryCacheProvider>
      </ConvexProvider>,
    );
    expect(fake.subscribes()).toBe(0);
  });

  it("holds the blank search a picker opens with, and nothing typed after it", () => {
    const held: string[] = [];
    const client = {
      watchQuery: (_query: unknown, args: { query: string }) => ({
        onUpdate: () => {
          held.push(args.query);
          return () => {};
        },
      }),
    } as unknown as ConvexReactClient;
    const search = makeFunctionReference<"query", { query: string }, string>("search:palette");
    function Picker({ text }: { text: string | null }) {
      useSearchQuery(search, text);
      return null;
    }
    const picker = (text: string | null) => (
      <ConvexProvider client={client}>
        <QueryCacheProvider>
          <Picker text={text} />
        </QueryCacheProvider>
      </ConvexProvider>
    );
    const view = render(picker(null));
    for (const text of ["", "노", "노트", ""]) {
      view.rerender(picker(text));
    }
    expect(held).toEqual([""]);
  });

  it("still reads the value through Convex's useQuery", () => {
    vi.mocked(useConvexQuery).mockReturnValue("body");
    let seen: unknown;
    function Reader() {
      seen = useQuery(getNote, { noteId: "a" });
      return null;
    }
    render(<Reader />);
    expect(seen).toBe("body");
  });
});

describe("what the device keeps", () => {
  const KEY = cacheKey(getNote, { noteId: "a" });
  const device = () => createDeviceCache("alice", memoryCacheStorage());

  /** A client whose one query answers what the test says, with as many edits unanswered. */
  function answering() {
    let tell = () => {};
    let onConnection = () => {};
    let inflightMutations = 0;
    const asked: unknown[] = [];
    let answer = (): unknown => undefined;
    const client = {
      connectionState: () => ({ isWebSocketConnected: true, inflightMutations }),
      subscribeToConnectionState: (listener: () => void) => {
        onConnection = listener;
        return () => {};
      },
      watchQuery: (_query: unknown, args: unknown) => ({
        onUpdate: (listener: () => void) => {
          asked.push(args);
          tell = listener;
          return () => {};
        },
        localQueryResult: () => answer(),
      }),
    } as unknown as ConvexReactClient;
    return {
      client,
      asked,
      async answer(next: () => unknown, unanswered = 0) {
        answer = next;
        tell();
        // Convex tells of an edit's change before it counts the edit.
        inflightMutations = unanswered;
        await Promise.resolve();
      },
      settle(next: () => unknown) {
        answer = next;
        inflightMutations = 0;
        onConnection();
      },
    };
  }

  it("is each live result, until the server refuses the query", async () => {
    const kept = device();
    const { client, answer } = answering();
    createQueryCache(client, { idleMs: IDLE, maxIdle: 10, device: kept }).hold(getNote, { noteId: "a" });
    expect(kept.get(KEY)).toBeUndefined();
    await answer(() => "글");
    expect(kept.get(KEY)).toBe("글");
    await answer(() => null);
    expect(kept.get(KEY)).toBeNull();
    await answer(() => {
      throw new Error("Not found");
    });
    expect(kept.get(KEY)).toBeUndefined();
  });

  it("is not what an edit shows before the server has answered it", async () => {
    const kept = device();
    const { client, answer, settle } = answering();
    createQueryCache(client, { idleMs: IDLE, maxIdle: 10, device: kept }).hold(getNote, { noteId: "a" });
    await answer(() => "서버의 글");
    await answer(() => "아직 안 간 글", 1);
    expect(kept.get(KEY)).toBe("서버의 글");
    settle(() => "받아들인 글");
    expect(kept.get(KEY)).toBe("받아들인 글");
  });

  it("stands in until the live result, null included, and is told apart from it", () => {
    const kept = device();
    kept.put(KEY, "옛 글");
    const { client, asked } = answering();
    const seen: unknown[] = [];
    function Reader() {
      seen.push(useQueryResult(getNote, { noteId: "a" }));
      return null;
    }
    const app = (isConfirmed: boolean) => (
      <ConvexProvider client={client}>
        <ConnectionProvider isConfirmed={isConfirmed}>
          <QueryCacheProvider device={kept}>
            <Reader />
          </QueryCacheProvider>
        </ConnectionProvider>
      </ConvexProvider>
    );
    const view = render(app(false));
    expect(seen.at(-1)).toEqual({ value: "옛 글", served: "옛 글", isFromDevice: true, isAwaited: false });
    // Nothing is asked for before the session is confirmed.
    expect(asked).toEqual([]);
    expect(vi.mocked(useConvexQuery).mock.lastCall?.[1]).toBe("skip");

    vi.mocked(useConvexQuery).mockReturnValue(null);
    view.rerender(app(true));
    expect(seen.at(-1)).toEqual({ value: null, served: null, isFromDevice: false, isAwaited: false });
    expect(asked).toEqual([{ noteId: "a" }]);
  });
});

it("useForget removes every answer kept to the query, and no other, once it is over", async () => {
  const device = createDeviceCache("alice", memoryCacheStorage());
  const page = (from: string) => cacheKey(api.googleCalendar.page, { from });
  const status = cacheKey(api.googleCalendar.status, {});
  for (const key of [page("2026-11-29"), page("2026-12-27"), status]) {
    device.put(key, "값");
  }
  function Forget({ isOver }: { isOver: boolean }) {
    useForget(api.googleCalendar.page, isOver);
    return null;
  }
  const app = (isOver: boolean) => (
    <ConvexProvider client={{} as ConvexReactClient}>
      <QueryCacheProvider device={device}>
        <Forget isOver={isOver} />
      </QueryCacheProvider>
    </ConvexProvider>
  );
  const view = render(app(false));
  await device.ready;
  expect(device.get(page("2026-11-29"))).toBe("값");

  view.rerender(app(true));
  await vi.waitFor(() => expect(device.get(page("2026-12-27"))).toBeUndefined());
  expect(device.get(page("2026-11-29"))).toBeUndefined();
  expect(device.get(status)).toBe("값");
});

it("what is kept, asked for rather than shown, has the newest titles too", () => {
  const device = createDeviceCache("alice", memoryCacheStorage());
  const told = { status: "todo", detail: undefined, detailVersion: undefined, detailFolded: false, deleted: false };
  const found = (title: string) => [{ taskId: "t1", task: { _id: "t1", title, ...told } }] as unknown as Value;
  device.put(cacheKey(api.tasks.lookup, { taskIds: ["t1"] }), found("옛 제목"));
  device.put(cacheKey(api.tasks.list, {}), [{ _id: "t1", title: "새 제목", status: "todo", updatedAt: 1 }]);
  let kept!: KeptResults;
  function Reader() {
    kept = useKept();
    return null;
  }
  render(
    <ConvexProvider client={{} as ConvexReactClient}>
      <QueryCacheProvider device={device}>
        <Reader />
      </QueryCacheProvider>
    </ConvexProvider>,
  );
  expect(kept.get(api.tasks.lookup, { taskIds: ["t1"] })).toEqual(found("새 제목"));
  expect(kept.all(api.tasks.lookup)).toEqual([found("새 제목")]);
});

it("shows what was made here on a screen opened since, and only until the first answer", () => {
  const listeners: (() => void)[] = [];
  let open = 0;
  const client = {
    connectionState: () => ({ inflightMutations: 0 }),
    watchQuery: () => ({
      localQueryResult: () => undefined,
      onUpdate: (listener: () => void) => {
        open += 1;
        listeners.push(listener);
        return () => {
          open -= 1;
        };
      },
    }),
  } as unknown as ConvexReactClient;
  let standIn!: ReturnType<typeof useStandIn>;
  let seen: unknown;
  function Maker() {
    standIn = useStandIn();
    return null;
  }
  function Reader() {
    seen = useQueryResult(getNote, { noteId: "n1" });
    return null;
  }
  const app = (isOpen: boolean) => (
    <ConvexProvider client={client}>
      <QueryCacheProvider>
        <Maker />
        {isOpen ? <Reader /> : null}
      </QueryCacheProvider>
    </ConvexProvider>
  );
  const view = render(app(false));
  standIn(getNote, { noteId: "n1" }, "만든 모습");
  // However long the answer takes, what stands for it is not left without the query.
  vi.advanceTimersByTime(QUERY_CACHE_IDLE_MS * 2);
  expect(open).toBe(1);
  view.rerender(app(true));
  expect(seen).toEqual({ value: "만든 모습", served: undefined, isFromDevice: false, isAwaited: true });

  view.rerender(app(false));
  for (const listener of listeners) {
    listener();
  }
  view.rerender(app(true));
  expect(seen).toEqual({ value: undefined, served: undefined, isFromDevice: false, isAwaited: false });
  view.rerender(app(false));
  vi.advanceTimersByTime(QUERY_CACHE_IDLE_MS);
  expect(open).toBe(0);
});

describe("a query about what the server has not made yet", () => {
  const LOCAL = "local-00000000-0000-4000-8000-000000000001";
  const lookup = makeFunctionReference<"query", { taskIds: string[] }, string[]>("tasks:lookup");
  const shown: Overlay["shown"] = (_name, value, _args, isLocal) => (isLocal ? ({ _id: LOCAL } as never) : value);
  const seen: unknown[] = [];
  const asked = () => vi.mocked(useConvexQuery).mock.lastCall?.[1];

  function Reader({ noteId }: { noteId: string }) {
    seen.push(useQueryResult(getNote, { noteId }));
    return null;
  }
  const app = (noteId: string, names: Overlay["names"]) => (
    <OverlayContext value={{ names, shown }}>
      <Reader noteId={noteId} />
    </OverlayContext>
  );

  it("is not put to the server, and goes on as it was until the answer about its real id", () => {
    vi.mocked(useConvexQuery).mockReturnValue(undefined);
    const view = render(app(LOCAL, new Map()));
    expect(asked()).toBe("skip");
    expect(seen.at(-1)).toEqual({ value: { _id: LOCAL }, isFromDevice: false, isAwaited: false });

    const names = new Map([[LOCAL, "n1"]]);
    for (const noteId of [LOCAL, "n1"]) {
      view.rerender(app(noteId, names));
      expect(asked()).toEqual({ noteId: "n1" });
      expect(seen.at(-1)).toEqual({ value: { _id: "n1" }, isFromDevice: false, isAwaited: true });
    }

    vi.mocked(useConvexQuery).mockReturnValue("서버의 답");
    view.rerender(app("n1", names));
    expect(seen.at(-1)).toEqual({ value: "서버의 답", served: "서버의 답", isFromDevice: false, isAwaited: false });

    // Another 노트 is not shown as this one.
    vi.mocked(useConvexQuery).mockReturnValue(undefined);
    view.rerender(app("n2", names));
    expect(seen.at(-1)).toEqual({ value: undefined, isFromDevice: false, isAwaited: false });
  });

  it("asks for the others in a list", () => {
    function Lookup() {
      useQuery(lookup, { taskIds: ["t1", LOCAL] });
      return null;
    }
    render(<Lookup />);
    expect(asked()).toEqual({ taskIds: ["t1"] });
  });
});
