/**
 * A push service, and browsers that subscribe with it. The one Playwright brings has none behind it, and no notices
 * either, so what asks for them is answered here. The backend then pushes to this machine, and what it sent is read with the browser's own keys.
 */

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { BrowserContext, Page, Worker } from "@playwright/test";
import { type Browser, browser } from "../convex/push.fixtures.test.ts";
import type { PushTarget } from "../convex/webPush.ts";

export class PushService {
  readonly #server: Server;
  readonly #bodies = new Map<string, Buffer[]>();

  private constructor() {
    this.#server = createServer((request, response) => {
      const parts: Buffer[] = [];
      request.on("data", (part: Buffer) => parts.push(part));
      request.on("end", () => {
        this.#bodies.set(request.url!, [...(this.#bodies.get(request.url!) ?? []), Buffer.concat(parts)]);
        response.writeHead(201).end();
      });
    });
  }

  static async start(): Promise<PushService> {
    const service = new PushService();
    await new Promise<void>((listening) => service.#server.listen(0, "127.0.0.1", listening));
    return service;
  }

  /** Must be called before the browser opens the app. Its 사용자 allows notices when asked. */
  async serve(context: BrowserContext): Promise<Subscriber> {
    const { port } = this.#server.address() as AddressInfo;
    const path = `/${crypto.randomUUID()}`;
    const reader = await browser(`http://127.0.0.1:${port}${path}`);
    await context.addInitScript((target: PushTarget) => {
      // Not on a blank page.
      if (typeof PushManager === "undefined") {
        return;
      }
      let permission = localStorage.getItem("test.permission") ?? "default";
      Object.defineProperty(Notification, "permission", { get: () => permission });
      Notification.requestPermission = async () => {
        permission = "granted";
        localStorage.setItem("test.permission", permission);
        return "granted";
      };
      const KEY = "test.subscribed-with";
      const subscription = (key: string) => ({
        endpoint: target.endpoint,
        options: { applicationServerKey: Uint8Array.from(JSON.parse(key) as number[]).buffer },
        toJSON: () => ({ endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } }),
        unsubscribe: async () => {
          localStorage.removeItem(KEY);
          return true;
        },
      });
      const now = () => {
        const key = localStorage.getItem(KEY);
        return key === null ? null : subscription(key);
      };
      Object.assign(PushManager.prototype, {
        getSubscription: async () => now(),
        subscribe: async ({ applicationServerKey }: { applicationServerKey: Uint8Array }) => {
          localStorage.setItem(KEY, JSON.stringify([...applicationServerKey]));
          return now();
        },
      });
    }, reader.target);
    return new Subscriber(reader, () => this.#bodies.get(path) ?? []);
  }

  async stop(): Promise<void> {
    this.#server.closeAllConnections();
    await new Promise((closed) => this.#server.close(closed));
  }
}

export class Subscriber {
  readonly #reader: Browser;
  readonly #bodies: () => Buffer[];

  constructor(reader: Browser, bodies: () => Buffer[]) {
    this.#reader = reader;
    this.#bodies = bodies;
  }

  get count(): number {
    return this.#bodies().length;
  }

  /** What was pushed to it so far, as its service worker gets it. */
  pushed(): Promise<string[]> {
    return Promise.all(this.#bodies().map((body) => this.#reader.read(new Uint8Array(body))));
  }
}

export const isSubscribed = (page: Page): Promise<boolean> =>
  page.evaluate(() => localStorage.getItem("test.subscribed-with") !== null);

/** Of the types of a service worker, which clash with those of a page (service-worker/tsconfig.json). */
interface WorkerScope extends EventTarget {
  clients: { openWindow: (url: string) => Promise<null> };
  registration: { showNotification: (title: string, options: NotificationOptions) => Promise<void> };
  ExtendableEvent: new (type: string) => Event & { waitUntil: (work: Promise<unknown>) => void };
  /** Those on the screen of the device, by tag. */
  shown?: Map<string, { title: string; body?: string; data?: unknown }>;
}

const workerOf = (page: Page): Worker =>
  page
    .context()
    .serviceWorkers()
    .find((worker) => worker.url().startsWith(new URL(page.url()).origin))!;

/** Hands `text` to the service worker of `page`, as the browser does with what was pushed. */
export async function deliver(page: Page, text: string): Promise<void> {
  await workerOf(page).evaluate(() => {
    const worker = globalThis as unknown as WorkerScope;
    worker.shown ??= new Map();
    const { shown } = worker;
    worker.registration.showNotification = async (title, { tag = "", body, data }) =>
      void shown.set(tag, { title, body, data });
  });
  const cdp = await page.context().newCDPSession(page);
  const { origin } = new URL(page.url());
  const registrationId = await new Promise<string>((resolve) => {
    cdp.on("ServiceWorker.workerRegistrationUpdated", ({ registrations }) => {
      const mine = registrations.find(({ scopeURL }) => scopeURL.startsWith(origin));
      if (mine) {
        resolve(mine.registrationId);
      }
    });
    void cdp.send("ServiceWorker.enable");
  });
  await cdp.send("ServiceWorker.deliverPushMessage", { origin, registrationId, data: text });
  await cdp.detach();
}

/** What is on the screen of the device. */
export const noticesOf = (page: Page) =>
  workerOf(page).evaluate(() =>
    [...((globalThis as unknown as WorkerScope).shown?.values() ?? [])].map(({ title, body }) => ({ title, body })),
  );

/** Presses the last notice there is, and none is left. Returns what the worker opened a window for, which only a real press lets it do. */
export const pressNotice = (page: Page): Promise<string[]> =>
  workerOf(page).evaluate(async () => {
    const worker = globalThis as unknown as WorkerScope;
    const opened: string[] = [];
    worker.clients.openWindow = async (url) => {
      opened.push(url);
      return null;
    };
    const done: Promise<unknown>[] = [];
    const event = Object.assign(new worker.ExtendableEvent("notificationclick"), {
      notification: { data: [...(worker.shown?.values() ?? [])].at(-1)?.data, close: () => worker.shown?.clear() },
      waitUntil: (work: Promise<unknown>) => void done.push(work),
    });
    worker.dispatchEvent(event);
    await Promise.all(done);
    return opened;
  });
