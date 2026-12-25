/**
 * The query cache across a session, with the real Convex client and hooks over
 * a stand-in for the deployment's WebSocket: what a reopened screen shows, and
 * that logout leaves nothing for the next 사용자 (ADR-0025).
 */

import { act, cleanup, render, screen } from "@testing-library/react";
import { ConvexProviderWithAuth, ConvexReactClient } from "convex/react";
import { makeFunctionReference } from "convex/server";
import { useCallback } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useQuery } from "~/lib/query-cache.tsx";
import { AuthGate } from "../AuthGate.tsx";

vi.mock("../SignInScreen", () => ({ SignInScreen: () => <p>로그인</p> }));

const SCREENS = ["projects:overview", "tasks:get", "calendar:range", "auth:currentUser"];

/** What of the client's sync protocol the stand-in answers. */
type ClientMessage =
  | { type: "Authenticate"; tokenType: string; value: string; baseVersion: number }
  | {
      type: "ModifyQuerySet";
      newVersion: number;
      modifications: ({ type: "Add"; queryId: number; udfPath: string } | { type: "Remove"; queryId: number })[];
    };

/** Speaks the client's sync protocol; every query answers with who asked and the current revision. */
function fakeDeployment() {
  const queries = new Map<number, string>();
  let version = { querySet: 0, identity: 0, ts: 0 };
  let user: string | null = null;
  let revision = 1;
  let held: (() => void)[] | null = null;
  let socket: FakeSocket;

  const encodeTs = (n: number) => btoa(String.fromCharCode(n, 0, 0, 0, 0, 0, 0, 0));
  const wire = (v: typeof version) => ({ ...v, ts: encodeTs(v.ts) });
  const answer = (queryId: number) => ({
    type: "QueryUpdated",
    queryId,
    value: `${user} ${queries.get(queryId)} r${revision}`,
    logLines: [],
    journal: null,
  });
  const transition = (next: Partial<typeof version>, modifications: unknown[]) => {
    const before = version;
    version = { ...version, ...next, ts: version.ts + 1 };
    const message = { type: "Transition", startVersion: wire(before), endVersion: wire(version), modifications };
    const send = () => socket.onmessage?.({ data: JSON.stringify(message) });
    if (held) {
      held.push(send);
    } else {
      setTimeout(send);
    }
  };
  const receive = (message: ClientMessage) => {
    if (message.type === "Authenticate") {
      user = message.tokenType === "User" ? JSON.parse(atob(message.value.split(".")[1])).sub : null;
      transition({ identity: message.baseVersion + 1 }, [...queries.keys()].map(answer));
    } else if (message.type === "ModifyQuerySet") {
      const changes = message.modifications.map((m) => {
        if (m.type === "Remove") {
          queries.delete(m.queryId);
          return { type: "QueryRemoved", queryId: m.queryId };
        }
        queries.set(m.queryId, m.udfPath);
        return answer(m.queryId);
      });
      transition({ querySet: message.newVersion }, changes);
    }
  };

  const receiveText = (data: string) => receive(JSON.parse(data));

  class FakeSocket {
    readyState = 0;
    onopen?: () => void;
    onmessage?: (event: { data: string }) => void;
    onclose?: (event: { code: number; reason: string }) => void;
    constructor() {
      socket = this;
      setTimeout(() => {
        this.readyState = 1;
        this.onopen?.();
      });
    }
    readonly send = receiveText;
    close() {
      this.readyState = 3;
      this.onclose?.({ code: 1000, reason: "" });
    }
  }

  return {
    WebSocket: FakeSocket as unknown as typeof WebSocket,
    subscribed: () => [...queries.values()].sort(),
    change() {
      revision += 1;
      transition({}, [...queries.keys()].map(answer));
    },
    /** Keeps the answers back, as a slow network would, until released. */
    hold() {
      held = [];
      return () => {
        const waiting = held!;
        held = null;
        for (const send of waiting) {
          send();
        }
      };
    },
  };
}

const token = (sub: string) => {
  const iat = Math.floor(Date.now() / 1000);
  return `h.${btoa(JSON.stringify({ sub, iat, exp: iat + 3600 }))}.s`;
};

let signedIn: string | null;
function useAuth() {
  const user = signedIn;
  const fetchAccessToken = useCallback(async () => (user === null ? null : token(user)), [user]);
  return { isLoading: false, isAuthenticated: user !== null, fetchAccessToken };
}

/** Every value a screen has rendered, the first render's included. */
const shown = new Set<string>();
function Screen({ name }: { name: string }) {
  const value = useQuery(makeFunctionReference<"query", Record<string, never>, string>(name), {}) ?? "불러오는 중…";
  shown.add(value);
  return <p>{value}</p>;
}

function start() {
  const deployment = fakeDeployment();
  const client = new ConvexReactClient("http://127.0.0.1:1", {
    webSocketConstructor: deployment.WebSocket,
    unsavedChangesWarning: false,
  });
  const app = (screens: string[]) => (
    <ConvexProviderWithAuth client={client} useAuth={useAuth}>
      <AuthGate>
        <p>앱</p>
        {screens.map((name) => (
          <Screen key={name} name={name} />
        ))}
      </AuthGate>
    </ConvexProviderWithAuth>
  );
  const view = render(app([]));
  return {
    deployment,
    client,
    show(screens: string[], user: string | null = signedIn) {
      signedIn = user;
      shown.clear();
      view.rerender(app(screens));
    },
  };
}

let client: ConvexReactClient | undefined;
afterEach(async () => {
  cleanup();
  await client?.close();
  client = undefined;
});

describe("the query cache across a session", () => {
  it("shows a reopened screen at once, with what changed while it was closed", async () => {
    signedIn = "alice";
    const app = start();
    ({ client } = app);
    app.show(SCREENS);
    for (const name of SCREENS) {
      await screen.findByText(`alice ${name} r1`);
    }

    app.show([]);
    expect(app.deployment.subscribed()).toEqual([...SCREENS].sort());
    await act(async () => {
      app.deployment.change();
      await new Promise((done) => setTimeout(done, 10));
    });

    app.show(SCREENS);
    expect([...shown]).toEqual(SCREENS.map((name) => `alice ${name} r2`));
  });

  it("logout drops every held query, and the next 사용자 never sees the last one's data", async () => {
    signedIn = "alice";
    const app = start();
    ({ client } = app);
    app.show(SCREENS);
    for (const name of SCREENS) {
      await screen.findByText(`alice ${name} r1`);
    }
    app.show([SCREENS[0]]);

    app.show([], null);
    await screen.findByText("로그인");
    expect(app.deployment.subscribed()).toEqual([]);

    app.show([], "bob");
    await screen.findByText("앱");
    const release = app.deployment.hold();
    app.show(SCREENS);
    expect([...shown]).toEqual(["불러오는 중…"]);

    act(release);
    for (const name of SCREENS) {
      await screen.findByText(`bob ${name} r1`);
    }
    expect([...shown]).toEqual(["불러오는 중…", ...SCREENS.map((name) => `bob ${name} r1`)]);
  });
});
