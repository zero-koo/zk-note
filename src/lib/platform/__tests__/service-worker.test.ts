import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchServiceWorker } from "../service-worker.ts";

class Worker extends EventTarget {
  postMessage = vi.fn();
}
class Registration extends EventTarget {
  installing: Worker | null = null;
  waiting: Worker | null = null;
  active: Worker | null = null;
  update = vi.fn(async () => {});

  /** A version arrives, and waits where another is in charge. */
  receive(): void {
    const worker = new Worker();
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
  const worker = new Worker();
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
    expect(onFound).toHaveBeenCalledOnce();
    expect(container.registration.waiting!.postMessage).not.toHaveBeenCalled();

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
    expect(onFound).toHaveBeenCalledOnce();
  });

  it("tells, without reloading, when another tab applied a version", async () => {
    running();
    await start();
    container.dispatchEvent(new Event("controllerchange"));
    expect(onFound).toHaveBeenCalledOnce();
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
