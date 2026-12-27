/** The Android app as a page in it sees it (ADR-0057): a port that Chrome hands over, and what the app says and hears on it. */

import type { BrowserContext, Page } from "@playwright/test";
import app from "../android/app.json" with { type: "json" };

/** As the app writes it down. */
export interface AppCapture {
  id: string;
  text: string;
  to: string;
  date: string;
  at: number;
  userId?: string;
}

const SAY = "sayAsAndroidApp";

const say = (page: Page, message: unknown): Promise<void> =>
  page.evaluate(([name, text]) => (globalThis as unknown as Record<string, (message: string) => void>)[name](text), [
    SAY,
    JSON.stringify(message),
  ] as const);

export class AndroidApp {
  /** Its files: what it has not heard to be taken. */
  waiting: unknown[] = [];
  /** Whose the page said it is, each time it was opened. */
  readonly openedFor: string[] = [];
  /** Dies before it hears an answer. */
  isDeaf = false;

  /** Pages opened from now on are in the app. `name` is that of another app. */
  static async of(context: BrowserContext, { name = app.packageName } = {}): Promise<AndroidApp> {
    const self = new AndroidApp();
    await context.exposeBinding("tellAndroidApp", ({ page }, message: string) => self.#hear(page, JSON.parse(message)));
    await context.addInitScript(
      ([packageName, sayName]) => {
        const { port1, port2 } = new MessageChannel();
        const world = globalThis as unknown as Record<string, (message: string) => void>;
        port1.onmessage = ({ data }) => world.tellAndroidApp(data);
        world[sayName] = (message) => port1.postMessage(message);
        // Before the app's own script, which is async, may have come.
        document.addEventListener("DOMContentLoaded", () => {
          const origin = `android-app://${location.hostname}/${packageName}`;
          globalThis.dispatchEvent(new MessageEvent("message", { data: "", origin, ports: [port2] }));
        });
      },
      [name, SAY] as const,
    );
    return self;
  }

  /** Written in the small window while `page` is open. */
  async save(page: Page, capture: unknown): Promise<void> {
    this.waiting.push(capture);
    await say(page, { capture });
  }

  async #hear(page: Page, message: { open?: string; taken?: string }): Promise<void> {
    if (message.open !== undefined) {
      this.openedFor.push(message.open);
      for (const capture of this.waiting) {
        await say(page, { capture });
      }
    }
    if (message.taken !== undefined && !this.isDeaf) {
      this.waiting = this.waiting.filter((capture) => (capture as AppCapture | null)?.id !== message.taken);
    }
  }
}
