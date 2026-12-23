/**
 * Staying signed in through a bad network, with the real Convex client and
 * auth library over a stand-in for the deployment: only the server ending
 * the session, or the 사용자 logging out, leads to the login screen.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { makeFunctionReference } from "convex/server";
import { useAuthActions } from "@convex-dev/auth/react";

vi.mock("../SignInScreen", () => ({
  SignInScreen() {
    const { signIn } = useAuthActions();
    return <button onClick={() => void signIn("test", { user: "bob" })}>bob 으로 로그인</button>;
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
    dropSocket: () => {},
  };
  let issued = 0;
  const issue = (user: string) => {
    const iat = Math.floor(Date.now() / 1000);
    const claims = { sub: user, iat, exp: iat + TOKEN_LIFE_MS / 1000, jti: ++issued };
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
        if (this.closed) return;
        if (server.socketsDown) server.dropSocket();
        else this.onopen?.();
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
    reply(message: unknown) {
      setTimeout(() => !this.closed && this.onmessage?.({ data: JSON.stringify(message) }));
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
          if (change.type === "Add") this.queries.push(change.queryId);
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
    if (server.httpDown) throw new TypeError("Failed to fetch");
    const [{ refreshToken }] = JSON.parse(init.body).args;
    const user = refreshToken.split("|")[0];
    const tokens = server.ended.has(user) ? null : issue(user);
    if (server.holdHttp) await new Promise<void>((release) => server.holdHttp!.push(release));
    return new Response(JSON.stringify({ status: "success", value: { tokens }, logLines: [] }));
  };
  return { server, issue, fetch, WebSocket: FakeSocket };
}

/** In small steps, so that React renders between them as it would. */
async function pass(ms: number) {
  for (let left = ms; left > 0; left -= 500) await act(() => vi.advanceTimersByTimeAsync(Math.min(left, 500)));
}
const inApp = () => screen.queryByRole("textbox") !== null;
const atLogin = () => screen.queryByRole("button", { name: /으로 로그인/ }) !== null;

let deployment: ReturnType<typeof fakeDeployment>;
let server: ReturnType<typeof fakeDeployment>["server"];

/** Starts the app anew, as opening it does: only what is in localStorage is left. */
async function openApp() {
  cleanup();
  // The closed app runs no further. Clearing its timers also turns the clock back.
  const now = Date.now();
  vi.clearAllTimers();
  vi.setSystemTime(now);
  // The auth library's lock on refreshing, which dies with the app.
  delete (globalThis as { __convexAuthMutexes?: unknown }).__convexAuthMutexes;
  vi.resetModules();
  const { ConvexClientProvider } = await import("~/lib/convex");
  const { AuthGate } = await import("../AuthGate");
  const { useQuery } = await import("~/lib/query-cache");
  /** Takes the app down when the server sees a stranger, as `DraftsProvider` does. */
  function App() {
    const user = useQuery(makeFunctionReference<"query", Record<string, never>, string | null>("auth:currentUser"), {});
    if (!user) return <p>불러오는 중…</p>;
    return (
      <label>
        {user}
        <input />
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
  await pass(2_000);
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  deployment = fakeDeployment();
  server = deployment.server;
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
    window.dispatchEvent(new Event("online"));
    await pass(1_000);
    expect(inApp()).toBe(true);
  });

  it("keeps the app and its text when tokens expire before the socket can use them", async () => {
    await openApp();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "쓰던 글" } });

    // The machine half-wakes: a refresh gets through, the socket opens too late for it.
    server.socketsOpenAfterMs = TOKEN_LIFE_MS + 24_000;
    act(server.dropSocket);
    for (let i = 0; i < 60; i++) {
      await pass(5_000);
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
      await pass(3_000);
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
    await pass(2_000);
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
    expect(screen.getByRole("status").textContent).toContain("다시 연결하는 중");
    const lastMinute = server.refreshes.filter((at) => at > Date.now() - 60_000);
    expect(lastMinute.length).toBeGreaterThan(0);
    expect(lastMinute.length).toBeLessThanOrEqual(9);

    server.rejectsEveryToken = false;
    await pass(60_000);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByText("alice")).not.toBeNull();
  });
});

describe("logging out while the session is being recovered", () => {
  let reload: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    reload = vi.spyOn(window.location, "reload").mockImplementation(() => {});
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
    await pass(5_000);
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
    await pass(5_000);
    fireEvent.click(screen.getByRole("button", { name: "로그아웃" }));
    await pass(5_000);
    expect(reload).toHaveBeenCalledOnce();
    expect(localStorage.getItem(REFRESH_KEY)).toBeNull();
  });

  it("reloads the other tabs, whose refresh could store the last 사용자 again", async () => {
    await openApp();
    window.dispatchEvent(new StorageEvent("storage", { key: "zk-note.signing-out", newValue: null }));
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
    const held: (() => void)[] = (server.holdHttp = []);
    await pass(30_000);
    expect(held.length).toBeGreaterThan(0);

    // The worst order: the server never hears of the logout, whose answer would drop the tokens too.
    server.socketsDown = true;
    fireEvent.click(screen.getByRole("button", { name: "로그아웃" }));
    await pass(3_000);
    expect(reload).toHaveBeenCalledOnce();
    // The auth library asks to stay on the page while it refreshes.
    const leaving = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(false);
    // Answered after the tokens were dropped, before the page is gone.
    for (const answer of held) answer();
    await pass(500);
    expect(localStorage.getItem(JWT_KEY)).not.toBeNull();

    server.holdHttp = null;
    server.socketsDown = false;
    await openApp();
    await pass(5_000);
    expect(atLogin()).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "bob 으로 로그인" }));
    await pass(5 * 60_000);
    expect(inApp()).toBe(true);
    expect(screen.queryByText("bob")).not.toBeNull();
  });
});
