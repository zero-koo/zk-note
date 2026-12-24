/**
 * The desktop app without its Rust half, which this stands in for: the app picks its desktop adapter
 * (src/lib/platform/tauri.ts), and what that asks of Rust ends here. The files of a real app outlive its window, and so
 * does what is kept here.
 */

import type { BrowserContext, Page } from "@playwright/test";
import { QUIT_EVENT } from "../src/lib/platform/tauri";

type Args = Record<string, string>;

export class Desktop {
  /** The version on the update channel, or null when the app has the newest. */
  released: string | null = null;
  /** How far the app has come with it. */
  readonly steps: ("downloaded" | "installed" | "relaunched")[] = [];
  /** What the app keeps in its own directory (src-tauri/src/drafts.rs), by 사용자 and name. */
  readonly #drafts = new Map<string, string>();
  readonly #files = new Map<string, number[]>();
  #download = Promise.resolve();
  #filePut = Promise.resolve();
  /** What the page listens for a quit with. */
  #quitHandler: number | null = null;
  /** Whether it has said so (src-tauri/src/quit.rs). */
  #isListening = false;
  #listenDelay = 0;

  /** Must be called before the browser opens the app. */
  static async of(context: BrowserContext): Promise<Desktop> {
    const desktop = new Desktop();
    await context.exposeBinding("rust", ({ page }, command: string, args: Args, body?: number[]) =>
      desktop.#answer(page, command, args, body),
    );
    context.on("page", (page) =>
      page.on("request", (request) => {
        if (request.isNavigationRequest() && request.frame() === page.mainFrame()) desktop.#isListening = false;
      }),
    );
    await context.addInitScript(() => {
      const { rust } = window as unknown as {
        rust(
          command: string,
          args: object,
          body?: number[],
        ): Promise<{ bytes: number[] } | { value: unknown } | { error: string }>;
      };
      const callbacks: (() => void)[] = [];
      Object.assign(window, {
        __TAURI_INTERNALS__: {
          transformCallback: (callback: () => void) => callbacks.push(callback) - 1,
          runCallback: (id: number) => callbacks[id](),
          unregisterCallback: () => {},
          async invoke(command: string, args: object = {}, options?: { headers: object }) {
            const answer =
              args instanceof Uint8Array
                ? await rust(command, options!.headers, [...args])
                : await rust(command, { ...args });
            if ("error" in answer) throw answer.error;
            return "bytes" in answer ? new Uint8Array(answer.bytes).buffer : answer.value;
          },
        },
      });
    });
    return desktop;
  }

  /** Presses the window's close button. The app goes once the page has answered, or at once when that does not listen. */
  async quit(page: Page): Promise<void> {
    if (!this.#isListening || this.#quitHandler === null) return page.close();
    const closed = page.waitForEvent("close");
    await page.evaluate((id) => {
      const { __TAURI_INTERNALS__: tauri } = window as unknown as {
        __TAURI_INTERNALS__: { runCallback(id: number): void };
      };
      tauri.runCallback(id);
    }, this.#quitHandler);
    await closed;
  }

  /** It takes this long for a page to be known to listen for a quit. */
  slowToListen(ms: number): void {
    this.#listenDelay = ms;
  }

  /** The version takes until the returned function is called to arrive. */
  slowDownload(): () => void {
    let arrive = () => {};
    this.#download = new Promise((resolve) => (arrive = resolve));
    return arrive;
  }

  /** A file takes until the returned function is called to be written. */
  slowFiles(): () => void {
    let arrive = () => {};
    this.#filePut = new Promise((resolve) => (arrive = resolve));
    return arrive;
  }

  /** The edits not sent yet, in the app's own directory. Without the real ids of things made here, which stay. */
  get drafts(): string[] {
    return [...this.#drafts].filter(([key]) => !key.includes("/made-")).map(([, value]) => value);
  }

  get files(): string[] {
    return [...this.#files.keys()];
  }

  async #answer(page: Page, command: string, args: Args, body?: number[]) {
    const { userId } = args;
    const mine = (names: Iterable<string>) => [...names].filter((name) => name.startsWith(`${userId}/`));
    const nameOf = (path: string) => path.slice(userId.length + 1);
    switch (command) {
      case "drafts_list":
        return { value: mine(this.#drafts.keys()).map((path) => [nameOf(path), this.#drafts.get(path)]) };
      case "drafts_put":
        this.#drafts.set(`${userId}/${args.key}`, args.value);
        return { value: null };
      case "drafts_remove":
        this.#drafts.delete(`${userId}/${args.key}`);
        return { value: null };
      case "draft_files_ids":
        return { value: mine(this.#files.keys()).map(nameOf) };
      case "draft_file_put":
        await this.#filePut;
        this.#files.set(`${args["user-id"]}/${args["file-id"]}`, body!);
        return { value: null };
      case "draft_file_read": {
        const bytes = this.#files.get(`${userId}/${args.id}`);
        return bytes === undefined ? { error: "missing" } : { bytes };
      }
      case "draft_file_remove":
        this.#files.delete(`${userId}/${args.id}`);
        return { value: null };
      case "plugin:event|listen":
        if (args.event === QUIT_EVENT) this.#quitHandler = Number(args.handler);
        return { value: 1 };
      case "listen_for_quit":
        await new Promise((resolve) => setTimeout(resolve, this.#listenDelay));
        this.#isListening = true;
        return { value: null };
      case "quit_now":
        await page.close();
        return { value: null };
      case "plugin:updater|check":
        return { value: this.released && { rid: 1, currentVersion: "0.1.2", version: this.released, rawJson: {} } };
      case "plugin:updater|download":
        await this.#download;
        this.steps.push("downloaded");
        return { value: 2 };
      case "plugin:updater|install":
        this.steps.push("installed");
        return { value: null };
      case "plugin:process|restart":
        // The process is gone at once, with no word to the page and no answer.
        await page.close();
        this.steps.push("relaunched");
        return { value: null };
      default:
        return { error: `The stand-in for Rust does not know ${command}.` };
    }
  }
}
