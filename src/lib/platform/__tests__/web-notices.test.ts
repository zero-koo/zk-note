/** Subscribing this browser to what the server pushes. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fromBase64Url } from "../../../../convex/webPush.ts";
import { ARE_YOU_THERE, OPEN_DUE, webNotices } from "../web-notices.ts";

const OLD_KEY = "AAAA";
const KEY = "BBBB";

const subscriptionOf = (key: string) => {
  const subscription = {
    endpoint: `https://push.example/${key}`,
    options: { applicationServerKey: fromBase64Url(key).buffer },
    toJSON: () => ({ endpoint: subscription.endpoint, keys: { p256dh: "p", auth: "a" } }),
    unsubscribe: vi.fn(async () => {
      current = null;
      return true;
    }),
  };
  return subscription;
};
let current: ReturnType<typeof subscriptionOf> | null;
const subscribe = vi.fn(async ({ applicationServerKey }: { applicationServerKey: Uint8Array }) => {
  if (current) {
    throw new Error("InvalidStateError");
  }
  current = subscriptionOf(btoa(String.fromCharCode(...applicationServerKey)));
  return current;
});
let container: EventTarget;

function inBrowser({ permission = "default", userAgent = "Chrome", push = true } = {}) {
  const registration = { pushManager: { getSubscription: async () => current, subscribe } };
  container = Object.assign(new EventTarget(), {
    ready: Promise.resolve(registration),
    getRegistration: async () => registration,
  });
  vi.stubGlobal("navigator", { userAgent, maxTouchPoints: 0, serviceWorker: container });
  vi.stubGlobal("Notification", { permission, requestPermission: vi.fn(async () => "granted") });
  if (push) {
    vi.stubGlobal("PushManager", class {});
  }
}

beforeEach(() => {
  current = null;
  subscribe.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

it("subscribes with the server's key, and keeps the subscription it has", async () => {
  inBrowser();
  const target = await webNotices.subscribe(KEY);
  expect(target).toEqual({ endpoint: `https://push.example/${KEY}`, p256dh: "p", auth: "a" });
  expect(await webNotices.subscribe(KEY)).toEqual(target);
  expect(subscribe).toHaveBeenCalledTimes(1);
});

it("subscribes anew when the server's key is another", async () => {
  inBrowser();
  current = subscriptionOf(OLD_KEY);
  expect((await webNotices.subscribe(KEY)).endpoint).toBe(`https://push.example/${KEY}`);
});

it("unsubscribes, and says which address it was", async () => {
  inBrowser();
  current = subscriptionOf(KEY);
  expect(await webNotices.isSubscribed()).toBe(true);
  expect(await webNotices.unsubscribe()).toBe(`https://push.example/${KEY}`);
  expect(await webNotices.isSubscribed()).toBe(false);
  expect(await webNotices.unsubscribe()).toBeNull();
});

it("asks only where it was not answered before", async () => {
  inBrowser();
  expect(await webNotices.ask()).toBe("granted");
  inBrowser({ permission: "denied" });
  expect(await webNotices.ask()).toBe("denied");
  expect(Notification.requestPermission).not.toHaveBeenCalled();
});

it("tells a browser that has no push from an iPhone's that has it once installed", async () => {
  inBrowser({ push: false });
  expect(await webNotices.permission()).toBe("unsupported");
  inBrowser({ push: false, userAgent: "iPhone" });
  expect(await webNotices.permission()).toBe("notInstalled");
});

it("answers the service worker, which else opens another window", () => {
  inBrowser();
  const listener = vi.fn();
  const stop = webNotices.onOpened(listener);
  const port = { postMessage: vi.fn() };
  const say = (data: string) => container.dispatchEvent(Object.assign(new Event("message"), { data, ports: [port] }));
  say("something else");
  expect(listener).not.toHaveBeenCalled();
  say(ARE_YOU_THERE);
  expect(port.postMessage).toHaveBeenCalledTimes(1);
  expect(listener).not.toHaveBeenCalled();
  say(OPEN_DUE);
  expect(listener).toHaveBeenCalledTimes(1);
  stop();
  say(OPEN_DUE);
  expect(listener).toHaveBeenCalledTimes(1);
});
