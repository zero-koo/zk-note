/** Notices of the browser, which the server pushes to the service worker (service-worker/worker.ts, ADR-0046). */

import { fromBase64Url, toBase64Url } from "../../../convex/webPush";
import { isIos } from "../ios";
import { isStandalone } from "../install";
import type { NoticePermission, PushedNotices } from "./types";

/** What the service worker says when a notice is pressed. Must match `OPEN_DUE` in service-worker/worker.ts. */
export const OPEN_DUE = "open-due";

/** On the first visit the service worker has the whole app to fetch before it is ready. */
const READY_MS = 30_000;

const isSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

const permissionOf = (permission: globalThis.NotificationPermission): NoticePermission =>
  permission === "default" ? "notAsked" : permission;

function permissionNow(): NoticePermission {
  // Safari there has no push but in the installed app.
  if (!isSupported()) return isIos() && !isStandalone() ? "notInstalled" : "unsupported";
  return permissionOf(Notification.permission);
}

async function worker(): Promise<ServiceWorkerRegistration> {
  const late = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error("The service worker is not ready.")), READY_MS),
  );
  return await Promise.race([navigator.serviceWorker.ready, late]);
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
    const isOfKey = keyBefore != null && toBase64Url(new Uint8Array(keyBefore)) === serverKey;
    // The browser refuses to subscribe with another key while it has one.
    if (before && !isOfKey) await before.unsubscribe();
    const subscription =
      before && isOfKey
        ? before
        : await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromBase64Url(serverKey) });
    const { endpoint, keys } = subscription.toJSON();
    if (!endpoint || !keys?.p256dh || !keys.auth) throw new Error("The subscription has no address or keys.");
    return { endpoint, p256dh: keys.p256dh, auth: keys.auth };
  },

  async unsubscribe() {
    if (!isSupported()) return null;
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription) return null;
    await subscription.unsubscribe();
    return subscription.endpoint;
  },

  onOpened(listener) {
    if (!isSupported()) return () => {};
    const hear = ({ data, ports }: MessageEvent) => {
      if (data !== OPEN_DUE) return;
      // Without an answer the worker opens a window of its own.
      ports[0]?.postMessage(true);
      listener();
    };
    navigator.serviceWorker.addEventListener("message", hear);
    return () => navigator.serviceWorker.removeEventListener("message", hear);
  },
};
