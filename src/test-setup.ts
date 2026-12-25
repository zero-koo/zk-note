/**
 * Setup for the `src` test project.
 *
 * happy-dom gives us a `window` but no `localStorage` (verified on
 * happy-dom 20.10.6), and `ConvexAuthProvider` refuses to mount without one —
 * it is where the access and refresh tokens live (ADR-0007). Every environment
 * the app actually runs in has it, browser and Tauri WebView alike, so the gap
 * is the test environment's rather than the app's and it is filled here instead
 * of being worked around in `src/lib/convex.tsx`.
 *
 * A `Map` is enough: the tests care that tokens can be written and read back,
 * not about quota, events, or cross-origin rules.
 */

import { beforeEach } from "vitest";
import { memoryLocks } from "./test-locks.ts";

function createMemoryStorage(): Storage {
  const entries = new Map<string, string>();

  return {
    get length() {
      return entries.size;
    },
    key: (index) => [...entries.keys()][index] ?? null,
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => void entries.set(key, String(value)),
    removeItem: (key) => void entries.delete(key),
    clear: () => entries.clear(),
  };
}

// Tested by value, not by `in`: happy-dom declares the property and leaves it
// undefined, so an `in` check reports storage that is not there.
if (typeof globalThis.window !== "undefined" && !globalThis.localStorage) {
  Object.defineProperty(globalThis.window, "localStorage", {
    value: createMemoryStorage(),
    configurable: true,
  });
}

// Nor has it Web Locks, by which tabs share the unsent edits out.
const freshLocks = () => Object.defineProperty(navigator, "locks", { value: memoryLocks(), configurable: true });
freshLocks();
beforeEach(freshLocks);
