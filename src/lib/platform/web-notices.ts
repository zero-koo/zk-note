/** Notices of the browser, which the server pushes to the service worker (service-worker/worker.ts, ADR-0048). */

import { fromBase64Url, toBase64Url } from "../../../convex/webPush.ts";
import { isStandalone } from "../install.ts";
import { isIos } from "../ios.ts";
import { noop } from "../noop.ts";
import type { NoticePermission, PushedNotices } from "./types.ts";

/** What the service worker says when a notice is pressed. These must match those in service-worker/worker.ts. */
export const ARE_YOU_THERE = "are-you-there";
export const OPEN_DUE = "open-due";
export const OPENS_TASKS = "opens-tasks";

/** On the first visit the service worker has the whole app to fetch before it is ready. */
const READY_MS = 30_000;

const isSupported = () =>
  "serviceWorker" in navigator && "PushManager" in globalThis.window && "Notification" in globalThis.window;

const permissionOf = (permission: globalThis.NotificationPermission): NoticePermission =>
  permission === "default" ? "notAsked" : permission;

function permissionNow(): NoticePermission {
  // Safari there has no push but in the installed app.
  if (!isSupported()) {
    return isIos() && !isStandalone() ? "notInstalled" : "unsupported";
  }
  return permissionOf(Notification.permission);
}

async function worker(): Promise<ServiceWorkerRegistration> {
  const late = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error("The service worker is not ready.")), READY_MS),
  );
  return await Promise.race([navigator.serviceWorker.ready, late]);
}

async function subscriptionNow(): Promise<PushSubscription | null> {
  if (!isSupported()) {
    return null;
  }
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager.getSubscription()) ?? null;
}

export const webNotices: PushedNotices = {
  by: "server",

  permission: async () => permissionNow(),

  async ask() {
    const now = permissionNow();
    return now === "notAsked" ? permissionOf(await Notification.requestPermission()) : now;
  },

  async subscribe(serverKey) {
    const { pushManager } = await worker();
    const before = await pushManager.getSubscription();
    const keyBefore = before?.options.applicationServerKey;
    const isOfKey = keyBefore !== null && keyBefore !== undefined && toBase64Url(new Uint8Array(keyBefore)) === serverKey;
    // The browser refuses to subscribe with another key while it has one.
    if (before && !isOfKey) {
      await before.unsubscribe();
    }
    const subscription =
      before && isOfKey
        ? before
        : await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromBase64Url(serverKey) });
    const { endpoint, keys } = subscription.toJSON();
    if (!(endpoint && keys?.p256dh && keys.auth)) {
      throw new Error("The subscription has no address or keys.");
    }
    return { endpoint, p256dh: keys.p256dh, auth: keys.auth };
  },

  isSubscribed: async () => (await subscriptionNow()) !== null,

  async unsubscribe() {
    const subscription = await subscriptionNow();
    if (subscription === null) {
      return null;
    }
    await subscription.unsubscribe();
    return subscription.endpoint;
  },

  onOpened(listener) {
    if (!isSupported()) {
      return noop;
    }
    const hear = ({ data, ports }: MessageEvent) => {
      // Without an answer the worker opens a window of its own.
      if (data === ARE_YOU_THERE) {
        ports[0].postMessage(OPENS_TASKS);
      }
      if (data === OPEN_DUE) {
        listener();
      } else if (typeof data?.openTask === "string") {
        listener(data.openTask);
      }
    };
    navigator.serviceWorker.addEventListener("message", hear);
    return () => navigator.serviceWorker.removeEventListener("message", hear);
  },
};
