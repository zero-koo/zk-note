/**
 * The desktop app without its Rust half, which this stands in for: the app picks its desktop adapter
 * (src/lib/platform/tauri.ts), and what that asks of Rust ends here. The files of a real app outlive its window, and so
 * does what is kept here.
 */

import type { BrowserContext, Page } from "@playwright/test";
import { LOOPBACK_EVENT, QUIT_EVENT } from "../src/lib/platform/tauri.ts";
import { OWNER_EVENT, SAVED_EVENT } from "../src/lib/platform/tauri-capture.ts";
import { NOTICE_OPENED_EVENT } from "../src/lib/platform/tauri-notices.ts";
import type { NoticePermission, UnsavedCapture } from "../src/lib/platform/types.ts";

type Args = Record<string, string>;

/** Nothing listens there: what comes back to it is told with `comeBack`. */
export const LOOPBACK_PORT = 51_234;

const runCallback = (page: Page, handler: number, payload?: object): Promise<void> =>
  page.evaluate(
    ([id, told]) => {
      const { __TAURI_INTERNALS__: tauri } = globalThis.window as unknown as {
        __TAURI_INTERNALS__: { runCallback: (id: number, event: object) => void };
      };
      tauri.runCallback(id, { payload: told });
    },
    [handler, payload] as const,
  );

/** What waits for `promise` goes on once `resolve` is called. */
function gate(): { promise: Promise<void>; resolve: () => void } {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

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
  #unsavedRead = Promise.resolve();
  #unsavedKept = Promise.resolve();
  /** What the page listens for a quit with. */
  #quitHandler: number | null = null;
  /** Whether it has said so (src-tauri/src/quit.rs). */
  #isListening = false;
  #listenDelay = 0;
  /** What each open page listens for, but for a quit. */
  readonly #handlers = new Map<Page, Map<string, number>>();
  /** The shortcuts that cannot be had, and why. */
  readonly takenShortcuts = new Map<string, "system" | "otherApp">();
  /** The shortcut in force (src-tauri/src/capture). */
  captureShortcut: string | null = "Ctrl-Alt-KeyN";
  /** How often the 빠른 캡처 window has closed. */
  captureCloses = 0;
  /** Has the next 빠른 캡처 find no room on the disk. */
  refusesCapture = false;
  /** What it opened in the system browser. */
  readonly opened: string[] = [];
  /** What macOS says of notices, and what the 사용자 answers when asked (src-tauri/src/notices.rs). */
  noticePermission: NoticePermission = "notAsked";
  noticeAnswer: NoticePermission = "granted";
  readonly notices: { title: string; body: string; tag?: string; taskId?: string }[] = [];
  #openedNotice: { taskId: string | null } | null = null;
  /** What was written there and not put anywhere yet, by 사용자 and id. */
  readonly #captures = new Map<string, string>();
  #captureOwner = "nobody";
  /** What is being written there, by 사용자. */
  readonly #unsavedCaptures = new Map<string, UnsavedCapture>();

  /**
   * Must be called before the browser opens the app.
   *
   * @param isMac  Only there are a 빠른 캡처 and notices. The tests may run elsewhere.
   */
  static async of(context: BrowserContext, { isMac = false } = {}): Promise<Desktop> {
    const desktop = new Desktop();
    if (isMac) {
      await context.addInitScript(() => Object.defineProperty(navigator, "platform", { get: () => "MacIntel" }));
    }
    await context.exposeBinding("rust", ({ page }, command: string, args: Args, body?: number[]) =>
      desktop.#answer(page, command, args, body),
    );
    context.on("page", (page) =>
      page.on("request", (request) => {
        if (!request.isNavigationRequest() || request.frame() !== page.mainFrame()) {
          return;
        }
        desktop.#isListening = false;
        desktop.#handlers.delete(page);
      }),
    );
    await context.addInitScript(() => {
      const { rust } = globalThis.window as unknown as {
        rust: (
          command: string,
          args: object,
          body?: number[],
        ) => Promise<{ bytes: number[] } | { value: unknown } | { error: string }>;
      };
      const callbacks: ((event?: object) => void)[] = [];
      Object.assign(globalThis.window, {
        __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
        __TAURI_INTERNALS__: {
          transformCallback: (callback: (event?: object) => void) => callbacks.push(callback) - 1,
          runCallback: (id: number, event?: object) => callbacks[id](event),
          unregisterCallback: () => {},
          async invoke(command: string, args: object = {}, options?: { headers: object }) {
            const answer =
              args instanceof Uint8Array
                ? await rust(command, options!.headers, [...args])
                : await rust(command, { ...args });
            if ("error" in answer) {
              throw answer.error;
            }
            return "bytes" in answer ? new Uint8Array(answer.bytes).buffer : answer.value;
          },
        },
      });
    });
    return desktop;
  }

  /** Presses the window's close button. The app goes once the page has answered, or at once when that does not listen. */
  async quit(page: Page): Promise<void> {
    if (!this.#isListening || this.#quitHandler === null) {
      return page.close();
    }
    const closed = page.waitForEvent("close");
    await runCallback(page, this.#quitHandler);
    await closed;
  }

  /** Presses the last notice on screen. With no page open yet, that opens the app. */
  async pressNotice(): Promise<void> {
    this.#openedNotice = { taskId: this.notices.at(-1)?.taskId ?? null };
    await this.emit(NOTICE_OPENED_EVENT);
  }

  /** The system browser comes back to the listener with `code` (src-tauri/src/oauth_loopback.rs). */
  comeBack(code: string): Promise<void> {
    return this.emit(LOOPBACK_EVENT, { kind: "code", port: LOOPBACK_PORT, code });
  }

  /** Tells the pages that listen for it. */
  async emit(event: string, payload?: object): Promise<void> {
    for (const [page, handlers] of this.#handlers) {
      const handler = handlers.get(event);
      if (handler !== undefined && !page.isClosed()) {
        await runCallback(page, handler, payload);
      }
    }
  }

  /** The 빠른 캡처 not put into a 노트 or made a 태스크 yet. */
  get captures(): string[] {
    return [...this.#captures.values()];
  }

  /** What the 사용자 is writing there. */
  get unsavedCapture(): UnsavedCapture | undefined {
    return this.#unsavedCaptures.get(this.#captureOwner);
  }

  /** It takes this long for a page to be known to listen for a quit. */
  slowToListen(ms: number): void {
    this.#listenDelay = ms;
  }

  /** The version takes until the returned function is called to arrive. */
  slowDownload(): () => void {
    const { promise, resolve } = gate();
    this.#download = promise;
    return resolve;
  }

  /** A file takes until the returned function is called to be written. */
  slowFiles(): () => void {
    const { promise, resolve } = gate();
    this.#filePut = promise;
    return resolve;
  }

  /** What was left unsaved in the 빠른 캡처 takes until the returned function is called to be read. */
  slowUnsaved(): () => void {
    const { promise, resolve } = gate();
    this.#unsavedRead = promise;
    return resolve;
  }

  /** What is being written in the 빠른 캡처 is kept, and until the returned function is called the page is not told so. */
  slowKeeping(): () => void {
    const { promise, resolve } = gate();
    this.#unsavedKept = promise;
    return resolve;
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
        if (args.event === QUIT_EVENT) {
          this.#quitHandler = Number(args.handler);
        } else {
          this.#handlers.set(page, (this.#handlers.get(page) ?? new Map()).set(args.event, Number(args.handler)));
        }
        return { value: 1 };
      case "plugin:event|unlisten":
        this.#handlers.get(page)?.delete(args.event);
        return { value: null };
      case "capture_shortcut":
        return {
          value: { keys: this.captureShortcut, problem: this.takenShortcuts.get(this.captureShortcut ?? "") ?? null },
        };
      case "capture_set_shortcut": {
        const problem = this.takenShortcuts.get(args.keys) ?? null;
        if (problem === null) {
          this.captureShortcut = args.keys;
        }
        return { value: problem };
      }
      case "capture_pause_shortcut":
      case "capture_resume_shortcut":
        return { value: null };
      case "capture_unsaved": {
        const showing = {
          writer: this.#captureOwner === "nobody" ? null : this.#captureOwner,
          unsaved: this.unsavedCapture ?? null,
        };
        await this.#unsavedRead;
        return { value: showing };
      }
      case "capture_keep_unsaved":
        this.#unsavedCaptures.set(args.writer ?? this.#captureOwner, args.unsaved as unknown as UnsavedCapture);
        await this.#unsavedKept;
        return { value: null };
      case "capture_save":
        if (this.refusesCapture) {
          return { error: "No space left on device" };
        }
        this.#captures.set(`${args.writer ?? this.#captureOwner}/${args.id}`, args.value);
        this.#unsavedCaptures.set(args.writer ?? this.#captureOwner, {
          text: "",
          to: JSON.parse(args.value).to,
          asTyped: [],
        });
        this.captureCloses += 1;
        await this.emit(SAVED_EVENT);
        return { value: null };
      case "capture_close":
        this.captureCloses += 1;
        return { value: null };
      case "captures_waiting":
        for (const [path, value] of [...this.#captures].filter(([kept]) => kept.startsWith("nobody/"))) {
          this.#captures.delete(path);
          this.#captures.set(path.replace("nobody", userId), value);
        }
        if (this.#captureOwner !== userId) {
          this.#captureOwner = userId;
          const nobodys = this.#unsavedCaptures.get("nobody");
          this.#unsavedCaptures.delete("nobody");
          if (nobodys !== undefined && !this.#unsavedCaptures.has(userId)) {
            this.#unsavedCaptures.set(userId, nobodys);
          }
          await this.emit(OWNER_EVENT);
        }
        return { value: mine(this.#captures.keys()).map((path) => [nameOf(path), this.#captures.get(path)]) };
      case "captures_remove":
        this.#captures.delete(`${userId}/${args.id}`);
        return { value: null };
      case "notice_permission":
        return { value: this.noticePermission };
      case "notice_ask":
        if (this.noticePermission === "notAsked") {
          this.noticePermission = this.noticeAnswer;
        }
        return { value: this.noticePermission };
      case "notice_show":
        this.notices.push({ title: args.title, body: args.body, ...(args.tag && { tag: args.tag, taskId: args.taskId }) });
        return { value: null };
      case "notice_take_opened": {
        const opened = this.#openedNotice;
        this.#openedNotice = null;
        return { value: opened };
      }
      case "listen_for_quit":
        await new Promise((resolve) => setTimeout(resolve, this.#listenDelay));
        this.#isListening = true;
        return { value: null };
      case "quit_now":
        await page.close();
        return { value: null };
      case "start_oauth_listener":
        return { value: LOOPBACK_PORT };
      case "plugin:opener|open_url":
        this.opened.push(args.url);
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
