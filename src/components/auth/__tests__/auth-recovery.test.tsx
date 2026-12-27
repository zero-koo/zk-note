/**
 * Opening the app and staying signed in through a bad network, with the real Convex client and
 * auth library over a stand-in for the deployment: only the server ending
 * the session, or the 사용자 logging out, leads to the login screen.
 */

import { useAuthActions } from "@convex-dev/auth/react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ConvexReactClient } from "convex/react";
import { makeFunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryCacheStorage, memoryFileStorage } from "~/test-cache-storage.ts";
import { api } from "../../../../convex/_generated/api.js";

const kept = memoryCacheStorage();
const keptTasks = memoryCacheStorage();
vi.mock("~/lib/device-cache-storage", () => ({
  indexedDbStorage: (name: string) => (name === "zk-note-tasks" ? keptTasks : kept),
}));
const keptFiles = memoryFileStorage();
vi.mock("~/lib/attachment-files-storage", () => ({ indexedDbFileStorage: () => keptFiles }));

vi.mock("../SignInScreen", () => ({
  SignInScreen() {
    const { signIn } = useAuthActions();
    return (
      <button type="button" onClick={() => void signIn("test", { user: "bob" })}>
        bob 으로 로그인
      </button>
    );
  },
}));

const DEPLOYMENT_URL = "http://127.0.0.1:1";
const JWT_KEY = "__convexAuthJWT_http1270011";
const REFRESH_KEY = "__convexAuthRefreshToken_http1270011";
const TOKEN_LIFE_MS = 30_000;

/** Issues tokens over HTTP and WebSocket and checks them, as the deployment does. */
function fakeDeployment() {
  const server = {
    /** Plain HTTP, which the refresh goes over, fails as with no network. */
    httpDown: false,
    /** Answers to a refresh wait for `release`. */
    holdHttp: null as (() => void)[] | null,
    socketsOpenAfterMs: 0,
    socketsDown: false,
    rejectsEveryToken: false,
    ended: new Set<string>(),
    refreshes: [] as number[],
    /** Who asked for each query, `null` for nobody. */
    askedBy: [] as (string | null)[],
    dropSocket: () => {},
  };
  let issued = 0;
  const issue = (user: string) => {
    issued += 1;
    const iat = Math.floor(Date.now() / 1000);
    const claims = { sub: user, iat, exp: iat + TOKEN_LIFE_MS / 1000, jti: issued };
    return { token: `h.${btoa(JSON.stringify(claims))}.s`, refreshToken: `${user}|${issued}` };
  };
  const encodeTs = (n: number) => btoa(String.fromCharCode(n, 0, 0, 0, 0, 0, 0, 0));

  class FakeSocket {
    onopen?: () => void;
    onmessage?: (event: { data: string }) => void;
    onclose?: (event: { code: number; reason: string }) => void;
    version = { querySet: 0, identity: 0, ts: 0 };
    queries: number[] = [];
    user: string | null = null;
    closed = false;
    constructor() {
      server.dropSocket = () => {
        this.closed = true;
        this.onclose?.({ code: 1006, reason: "" });
      };
      setTimeout(() => {
        if (this.closed) {
          return;
        }
        if (server.socketsDown) {
          server.dropSocket();
        } else {
          this.onopen?.();
        }
      }, server.socketsOpenAfterMs);
    }
    /** Every query is answered with who asked, `null` for nobody, as `auth.currentUser` is. */
    transition(next: Partial<typeof this.version>) {
      const start = this.version;
      this.version = { ...start, ...next, ts: start.ts + 1 };
      const wire = (v: typeof start) => ({ ...v, ts: encodeTs(v.ts) });
      this.reply({
        type: "Transition",
        startVersion: wire(start),
        endVersion: wire(this.version),
        modifications: this.queries.map((queryId) => ({
          type: "QueryUpdated",
          queryId,
          value: this.user,
          logLines: [],
          journal: null,
        })),
      });
    }
    /**
     * After 1ms, so that answers come in the order asked, as over a real socket. With no delay the fake clock runs a
     * timer set between its ticks before one set in the last, and the client refuses the answer: "Invalid start version".
     */
    reply(message: unknown) {
      setTimeout(() => !this.closed && this.onmessage?.({ data: JSON.stringify(message) }), 1);
    }
    send(data: string) {
      const message = JSON.parse(data);
      if (message.type === "Action") {
        const { params } = message.args[0];
        const result = message.udfPath === "auth:signIn" ? { tokens: issue(params.user) } : null;
        this.reply({ type: "ActionResponse", requestId: message.requestId, success: true, result, logLines: [] });
      }
      if (message.type === "Authenticate") {
        const claims = message.tokenType === "User" ? JSON.parse(atob(message.value.split(".")[1])) : null;
        if (claims && (server.rejectsEveryToken || claims.exp * 1000 <= Date.now())) {
          this.reply({
            type: "AuthError",
            error: "Could not verify token",
            baseVersion: message.baseVersion,
            authUpdateAttempted: true,
          });
          return;
        }
        this.user = claims?.sub ?? null;
        this.transition({ identity: message.baseVersion + 1 });
      }
      if (message.type === "ModifyQuerySet") {
        for (const change of message.modifications) {
          this.queries = this.queries.filter((id) => id !== change.queryId);
          if (change.type !== "Add") {
            continue;
          }
          this.queries.push(change.queryId);
          server.askedBy.push(this.user);
        }
        this.transition({ querySet: message.newVersion });
      }
    }
    close() {
      this.closed = true;
      setTimeout(() => this.onclose?.({ code: 1000, reason: "" }));
    }
  }

  const fetch = async (_url: unknown, init: { body: string }) => {
    server.refreshes.push(Date.now());
    if (server.httpDown) {
      throw new TypeError("Failed to fetch");
    }
    const [{ refreshToken }] = JSON.parse(init.body).args;
    const [user] = refreshToken.split("|");
    const tokens = server.ended.has(user) ? null : issue(user);
    if (server.holdHttp) {
      await new Promise<void>((release) => server.holdHttp!.push(release));
    }
    return Response.json({ status: "success", value: { tokens }, logLines: [] });
  };
  return { server, issue, fetch, WebSocket: FakeSocket };
}

/** In small steps, so that React renders between them as it would. */
async function pass(ms: number) {
  for (let left = ms; left > 0; left -= 500) {
    await act(() => vi.advanceTimersByTimeAsync(Math.min(left, 500)));
  }
}
const inApp = () => screen.queryByRole("textbox") !== null;
const atLogin = () => screen.queryByRole("button", { name: /으로 로그인/u }) !== null;

let deployment: ReturnType<typeof fakeDeployment>;
let server: ReturnType<typeof fakeDeployment>["server"];
let client: ConvexReactClient;
const canEdit = () => !screen.getByText<HTMLButtonElement>("고치기").disabled;

/** Starts the app anew, as opening it does: only what is in localStorage is left. */
async function openApp() {
  cleanup();
  // The closed app runs no further. Clearing its timers also turns the clock back.
  const now = Date.now();
  vi.clearAllTimers();
  vi.setSystemTime(now);
  // The auth library's lock on refreshing, which dies with the app.
  Reflect.deleteProperty(globalThis, "__convexAuthMutexes");
  vi.resetModules();
  const { ConvexClientProvider } = await import("~/lib/convex.tsx");
  const { AuthGate } = await import("../AuthGate.tsx");
  const { useQuery } = await import("~/lib/query-cache.tsx");
  const { useEditLock } = await import("~/lib/connection.tsx");
  const { useConvex } = await import("convex/react");
  /** Takes the app down when the server sees a stranger, as `DraftsProvider` does. */
  function App() {
    const user = useQuery(makeFunctionReference<"query", Record<string, never>, string | null>("auth:currentUser"), {});
    const lock = useEditLock();
    client = useConvex();
    if (!user) {
      return <p>불러오는 중…</p>;
    }
    return (
      <label>
        {user}
        <input />
        <button {...lock}>고치기</button>
      </label>
    );
  }
  render(
    <ConvexClientProvider>
      <AuthGate>
        <App />
      </AuthGate>
    </ConvexClientProvider>,
  );
  await pass(2000);
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  void kept.clear();
  deployment = fakeDeployment();
  ({ server } = deployment);
  vi.stubEnv("VITE_CONVEX_URL", DEPLOYMENT_URL);
  vi.stubGlobal("WebSocket", deployment.WebSocket);
  vi.stubGlobal("fetch", deployment.fetch);
  // happy-dom holds null here, where a browser without the API has nothing.
  vi.spyOn(navigator, "locks", "get").mockReturnValue(undefined as unknown as LockManager);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  const { token, refreshToken } = deployment.issue("alice");
  localStorage.setItem(JWT_KEY, token);
  localStorage.setItem(REFRESH_KEY, refreshToken);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("stands in for a deployment whose answers come in the order asked", async () => {
  const socket = new deployment.WebSocket();
  const heard: number[] = [];
  socket.onmessage = ({ data }) => heard.push(JSON.parse(data).endVersion.querySet);
  const ask = (newVersion: number) => socket.send(JSON.stringify({ type: "ModifyQuerySet", newVersion, modifications: [] }));
  setTimeout(() => ask(1), 10);
  await vi.advanceTimersByTimeAsync(10);
  ask(2);
  await vi.advanceTimersByTimeAsync(10);
  expect(heard).toEqual([1, 2]);
});

describe("staying signed in", () => {
  it("opens the app once the network is back, when the refresh failed on it", async () => {
    vi.setSystemTime(Date.now() + 2 * TOKEN_LIFE_MS);
    server.httpDown = true;
    await openApp();
    await pass(20_000);
    expect(inApp()).toBe(false);
    expect(atLogin()).toBe(false);

    server.httpDown = false;
    await pass(20_000);
    expect(inApp()).toBe(true);
    expect(screen.queryByText("alice")).not.toBeNull();
  });

  it("does not sit out a long wait when the device says it is online again", async () => {
    vi.setSystemTime(Date.now() + 2 * TOKEN_LIFE_MS);
    server.httpDown = true;
    await openApp();
    await pass(5 * 60_000);

    server.httpDown = false;
    globalThis.dispatchEvent(new Event("online"));
    await pass(1000);
    expect(inApp()).toBe(true);
  });

  it("keeps the app and its text when tokens expire before the socket can use them", async () => {
    await openApp();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "쓰던 글" } });

    // The machine half-wakes: a refresh gets through, the socket opens too late for it.
    server.socketsOpenAfterMs = TOKEN_LIFE_MS + 24_000;
    act(server.dropSocket);
    for (let i = 0; i < 60; i++) {
      await pass(5000);
      expect(atLogin()).toBe(false);
    }
    server.socketsOpenAfterMs = 0;
    await pass(120_000);

    expect(screen.queryByText("alice")).not.toBeNull();
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("쓰던 글");
  });

  it("asks nothing as a stranger when the socket drops while it waits to try again", async () => {
    await openApp();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "쓰던 글" } });
    server.rejectsEveryToken = true;
    for (let i = 0; i < 100; i++) {
      act(server.dropSocket);
      await pass(3000);
      expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("쓰던 글");
    }
  });

  it("goes to the login screen when the server has ended the session", async () => {
    await openApp();
    server.ended.add("alice");
    await pass(TOKEN_LIFE_MS);

    expect(atLogin()).toBe(true);
    expect(localStorage.getItem(REFRESH_KEY)).toBeNull();
  });

  it("lets the next 사용자 in at once after the server ended the last one's session", async () => {
    await openApp();
    server.ended.add("alice");
    await pass(TOKEN_LIFE_MS + 60_000);

    fireEvent.click(screen.getByRole("button", { name: "bob 으로 로그인" }));
    await pass(2000);
    expect(inApp()).toBe(true);
    await pass(5 * 60_000);
    expect(screen.queryByText("bob")).not.toBeNull();
  });

  it("asks less and less often while the server refuses every token, and says so", async () => {
    await openApp();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "쓰던 글" } });
    server.rejectsEveryToken = true;
    act(server.dropSocket);
    await pass(5 * 60_000);

    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("쓰던 글");
    expect(screen.getByRole("status").textContent).toContain("연결이 끊겼습니다");
    const lastMinute = server.refreshes.filter((at) => at > Date.now() - 60_000);
    expect(lastMinute.length).toBeGreaterThan(0);
    expect(lastMinute.length).toBeLessThanOrEqual(9);

    server.rejectsEveryToken = false;
    await pass(60_000);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByText("alice")).not.toBeNull();
  });
});

/** The network is gone, and with it every way to the server. */
function cutNetwork() {
  server.httpDown = true;
  server.socketsDown = true;
}
function restoreNetwork() {
  server.httpDown = false;
  server.socketsDown = false;
}

describe("opening on what this device kept", () => {
  beforeEach(async () => {
    await openApp();
    expect(kept.rows).toHaveLength(1);
    await keptFiles.put({ owner: "alice", id: "photo", bytes: 2, usedAt: 1 }, new Blob(["사"]), () => []);
  });

  it("shows it with no network, read-only and saying so, and goes on in place once connected", async () => {
    cutNetwork();
    await openApp();
    expect(screen.queryByText("alice")).not.toBeNull();
    expect(canEdit()).toBe(false);
    await expect(client.mutation(api.tasks.create, { title: "장보기" })).rejects.toThrow("accepted the session");
    await pass(3000);
    expect(screen.getByRole("status").textContent).toContain("마지막으로 본 내용");
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "찾던 말" } });

    restoreNetwork();
    await pass(60_000);
    expect(canEdit()).toBe(true);
    expect(screen.queryByRole("status")).toBeNull();
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("찾던 말");
  });

  it("asks the server nothing before it has accepted the session", async () => {
    server.askedBy = [];
    await openApp();
    expect(server.askedBy.length).toBeGreaterThan(0);
    expect(server.askedBy).not.toContain(null);
  });

  it("shows nothing of it to another 사용자", async () => {
    const { token, refreshToken } = deployment.issue("bob");
    localStorage.setItem(JWT_KEY, token);
    localStorage.setItem(REFRESH_KEY, refreshToken);
    cutNetwork();
    await openApp();
    await pass(5000);
    expect(inApp()).toBe(false);
    expect(screen.queryByText("alice")).toBeNull();
    expect(kept.rows).toEqual([]);
    expect(keptTasks.rows).toEqual([]);
    expect(keptFiles.files).toEqual([]);

    restoreNetwork();
    await pass(60_000);
    expect(screen.queryByText("bob")).not.toBeNull();
  });

  it("does not open on what another version kept", async () => {
    vi.stubGlobal("__CONVEX_VERSION__", "v2");
    cutNetwork();
    await openApp();
    expect(inApp()).toBe(false);
    expect(kept.rows).toEqual([]);
    // A file has no shape for the version to change.
    expect(keptFiles.files).toHaveLength(1);
  });

  it("deletes it when the server has ended the session", async () => {
    server.ended.add("alice");
    await pass(TOKEN_LIFE_MS);
    expect(atLogin()).toBe(true);
    expect(kept.rows).toEqual([]);
    expect(keptTasks.rows).toEqual([]);
    expect(keptFiles.files).toEqual([]);
  });

  /** The logout as the account menu asks for it. */
  async function logOut() {
    const { useSignOut } = await import("~/lib/sign-out.ts");
    const { ConvexClientProvider } = await import("~/lib/convex.tsx");
    function LogOut() {
      const signOut = useSignOut();
      return (
        <button type="button" onClick={() => void signOut()}>
          나가기
        </button>
      );
    }
    render(<LogOut />, { wrapper: ConvexClientProvider });
    fireEvent.click(screen.getByRole("button", { name: "나가기" }));
  }

  it("deletes it on logout with no network", async () => {
    const reload = vi.spyOn(globalThis.location, "reload").mockImplementation(() => {});
    cutNetwork();
    await openApp();
    await logOut();
    await pass(5000);
    expect(reload).toHaveBeenCalledOnce();
    expect(kept.rows).toEqual([]);
    expect(keptTasks.rows).toEqual([]);
    expect(keptFiles.files).toEqual([]);

    await openApp();
    expect(atLogin()).toBe(true);
  });

  it("deletes it on the next start when the app closes before logout could", async () => {
    vi.spyOn(globalThis.location, "reload").mockImplementation(() => {});
    cutNetwork();
    await openApp();
    const clear = vi.spyOn(kept, "clear").mockReturnValue(new Promise(() => {}));
    await logOut();
    await pass(100);
    expect(kept.rows).toHaveLength(1);

    clear.mockRestore();
    await keptFiles.put({ owner: "alice", id: "photo", bytes: 2, usedAt: 1 }, new Blob(["사"]), () => []);
    await openApp();
    expect(atLogin()).toBe(true);
    expect(screen.queryByText("alice")).toBeNull();
    expect(kept.rows).toEqual([]);
    expect(keptTasks.rows).toEqual([]);
    expect(keptFiles.files).toEqual([]);
  });
});

describe("edits still on their way", () => {
  it("are what only this client holds, not what the outbox keeps, a fold, nor what the app sends of itself", async () => {
    await openApp();
    const { hasUnsentEdits, SessionClient } = await import("~/lib/session-client.ts");
    cutNetwork();
    act(server.dropSocket);
    const body = { key: "k1", noteId: "note1" as never, title: "장보기", baseVersion: 1, doc: "{}", saveKey: "s1" };
    void (client as InstanceType<typeof SessionClient>).keptMutation(api.notes.applyBody, body);
    void client.mutation(api.tasks.update, { taskId: "task1" as never, detailFolded: true });
    void client.mutation(api.googleCalendar.look, { from: "2026-12-27" });
    void client.mutation(api.chats.markRead, { chatId: "chat1" as never, answeredAt: 1 });
    void client.mutation(api.attachments.recordImageSize, {
      attachmentId: "image1" as never,
      imageSize: { width: 1, height: 1 },
    });
    expect(hasUnsentEdits(client)).toBe(false);
    void client.mutation(api.tasks.create, { title: "장보기" });
    expect(hasUnsentEdits(client)).toBe(true);
  });
});

describe("logging out while the session is being recovered", () => {
  let reload: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    reload = vi.spyOn(globalThis.location, "reload").mockImplementation(() => {});
  });

  /** Opens with an expired token and no way to refresh it. */
  async function openUnreachable() {
    vi.setSystemTime(Date.now() + 2 * TOKEN_LIFE_MS);
    server.httpDown = true;
    await openApp();
    await pass(10_000);
  }

  it("ends without the server, and stays ended once it is back", async () => {
    await openUnreachable();
    fireEvent.click(screen.getByRole("button", { name: "로그아웃" }));
    await pass(5000);
    expect(reload).toHaveBeenCalledOnce();

    server.httpDown = false;
    await openApp();
    await pass(60_000);
    expect(atLogin()).toBe(true);
  });

  it("can be asked for when the app opens with no network at all", async () => {
    server.httpDown = true;
    server.socketsDown = true;
    await openApp();
    await pass(5000);
    fireEvent.click(screen.getByRole("button", { name: "로그아웃" }));
    await pass(5000);
    expect(reload).toHaveBeenCalledOnce();
    expect(localStorage.getItem(REFRESH_KEY)).toBeNull();
  });

  it("reloads the other tabs, whose refresh could store the last 사용자 again", async () => {
    await openApp();
    globalThis.dispatchEvent(new StorageEvent("storage", { key: "zk-note.signing-out", newValue: null }));
    expect(reload).toHaveBeenCalled();
  });

  it("is finished on the next start when the app closes midway", async () => {
    await openUnreachable();
    fireEvent.click(screen.getByRole("button", { name: "로그아웃" }));
    await pass(500);
    expect(reload).not.toHaveBeenCalled();

    server.httpDown = false;
    await openApp();
    await pass(60_000);
    expect(atLogin()).toBe(true);
  });

  it("does not bring the last 사용자 back when their refresh is answered late", async () => {
    vi.setSystemTime(Date.now() + 2 * TOKEN_LIFE_MS);
    server.httpDown = true;
    await openApp();
    await pass(10_000);
    server.httpDown = false;
    const held: (() => void)[] = [];
    server.holdHttp = held;
    await pass(30_000);
    expect(held.length).toBeGreaterThan(0);

    // The worst order: the server never hears of the logout, whose answer would drop the tokens too.
    server.socketsDown = true;
    fireEvent.click(screen.getByRole("button", { name: "로그아웃" }));
    await pass(3000);
    expect(reload).toHaveBeenCalledOnce();
    // The auth library asks to stay on the page while it refreshes.
    const leaving = new Event("beforeunload", { cancelable: true });
    globalThis.dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(false);
    // Answered after the tokens were dropped, before the page is gone.
    for (const answer of held) {
      answer();
    }
    await pass(500);
    expect(localStorage.getItem(JWT_KEY)).not.toBeNull();

    server.holdHttp = null;
    server.socketsDown = false;
    await openApp();
    await pass(5000);
    expect(atLogin()).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "bob 으로 로그인" }));
    await pass(5 * 60_000);
    expect(inApp()).toBe(true);
    expect(screen.queryByText("bob")).not.toBeNull();
  });
});
