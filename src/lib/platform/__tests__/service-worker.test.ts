import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchServiceWorker } from "../service-worker.ts";

class Worker extends EventTarget {
  readonly version: string;
  constructor(version = "new") {
    super();
    this.version = version;
  }
  postMessage = vi.fn((message: string, ports?: MessagePort[]) => {
    if (message === "which-version") {
      ports![0].postMessage(this.version);
    }
  });
}
class Registration extends EventTarget {
  installing: Worker | null = null;
  waiting: Worker | null = null;
  active: Worker | null = null;
  update = vi.fn(async () => {});

  /** A version arrives, and waits where another is in charge. */
  receive(version?: string): void {
    const worker = new Worker(version);
    this.installing = worker;
    this.dispatchEvent(new Event("updatefound"));
    this.installing = null;
    this.waiting = worker;
    worker.dispatchEvent(new Event("statechange"));
  }
}
class Container extends EventTarget {
  controller: Worker | null = null;
  registration = new Registration();
  register = vi.fn(async () => this.registration);
}

let container: Container;
const reload = vi.fn();
const onFound = vi.fn();
let stop: () => void;
const start = async () => {
  stop = watchServiceWorker(onFound);
  await vi.waitFor(() => expect(container.register).toHaveBeenCalled());
  await Promise.resolve();
};

beforeEach(() => {
  container = new Container();
  document.head.innerHTML = '<meta name="zk-note-shell" content="old">';
  onFound.mockClear();
  reload.mockClear();
  Object.defineProperty(navigator, "serviceWorker", { value: container, configurable: true });
  vi.spyOn(globalThis.location, "reload").mockImplementation(reload);
});
afterEach(() => {
  stop();
  Reflect.deleteProperty(navigator, "serviceWorker");
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const running = () => {
  const worker = new Worker("old");
  container.registration.active = worker;
  container.controller = worker;
};

describe("watchServiceWorker", () => {
  it("says nothing of the first worker, waiting or taking over", async () => {
    await start();
    container.registration.receive();
    container.dispatchEvent(new Event("controllerchange"));
    expect(onFound).not.toHaveBeenCalled();
  });

  it("tells of a version that waits, and reloads only once told to and it has taken over", async () => {
    running();
    await start();
    container.registration.receive();
    await vi.waitFor(() => expect(onFound).toHaveBeenCalledOnce());
    expect(container.registration.waiting!.postMessage).not.toHaveBeenCalledWith("take-over");

    void onFound.mock.calls[0][0].installAndRelaunch();
    await vi.waitFor(() => expect(container.registration.waiting!.postMessage).toHaveBeenCalledWith("take-over"));
    expect(reload).not.toHaveBeenCalled();
    container.dispatchEvent(new Event("controllerchange"));
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
  });

  it("tells of a version found in an earlier visit", async () => {
    running();
    container.registration.waiting = new Worker();
    await start();
    await vi.waitFor(() => expect(onFound).toHaveBeenCalledOnce());
  });

  it("says nothing of the version the page already is, waiting or taking over", async () => {
    running();
    await start();
    container.registration.receive("old");
    const { waiting } = container.registration;
    await vi.waitFor(() => expect(waiting!.postMessage).toHaveBeenCalled());
    container.controller = waiting;
    container.dispatchEvent(new Event("controllerchange"));
    await vi.waitFor(() => expect(waiting!.postMessage).toHaveBeenCalledTimes(2));
    await new Promise((passed) => setTimeout(passed, 20));
    expect(onFound).not.toHaveBeenCalled();
  });

  it("tells of a waiting version that does not say which it is", async () => {
    vi.useFakeTimers();
    running();
    container.registration.waiting = new Worker();
    container.registration.waiting.postMessage.mockImplementation(() => {});
    stop = watchServiceWorker(onFound);
    await vi.advanceTimersByTimeAsync(5000);
    expect(onFound).toHaveBeenCalledOnce();
  });

  it("tells, without reloading, when another tab applied a version", async () => {
    running();
    await start();
    container.controller = new Worker();
    container.dispatchEvent(new Event("controllerchange"));
    await vi.waitFor(() => expect(onFound).toHaveBeenCalledOnce());
    expect(reload).not.toHaveBeenCalled();
  });

  it("looks for a version on coming back to the screen and every hour, until stopped", async () => {
    vi.useFakeTimers();
    await start();
    document.dispatchEvent(new Event("visibilitychange"));
    expect(container.registration.update).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60 * 60 * 1000);
    expect(container.registration.update).toHaveBeenCalledTimes(2);
    stop();
    vi.advanceTimersByTime(60 * 60 * 1000);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(container.registration.update).toHaveBeenCalledTimes(2);
  });

  it("does without where the browser has no service workers", () => {
    Reflect.deleteProperty(navigator, "serviceWorker");
    stop = watchServiceWorker(onFound);
    expect(onFound).not.toHaveBeenCalled();
  });
});
