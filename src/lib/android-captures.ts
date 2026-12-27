/**
 * What was written in the small window of the Android app (ADR-0057). The app keeps each in a file until it hears that it
 * was taken, and hands it over again until then. So those taken are remembered here, or they would go in twice.
 */

import { onAppConnected, onAppMessage, tellApp } from "./android-app.ts";
import { isTooLong, withDueSaid } from "./captured.ts";
import { deviceDatabase } from "./device-db.ts";
import { localDate } from "./local-date.ts";
import type { Capture, WaitingCaptures } from "./platform/types.ts";

interface Offered {
  /** Whose the app was when it was written. None where nobody had logged in yet: it is of whoever does first. */
  userId?: string;
  capture: Capture;
}

/** In IndexedDB, where the outbox is: Chrome writes localStorage down later, and killed before that it would forget. */
const store = deviceDatabase("zk-note-android-captures", { taken: ["id"] });
const isTaken = async (id: string) => (await store((tx) => tx.objectStore("taken").count([id]), "readonly")) !== 0;
const markTaken = (id: string) => store((tx) => void tx.objectStore("taken").put({ id, at: Date.now() }));

const offered = new Map<string, Offered>();
const listeners = new Set<() => void>();
let openFor: string | null = null;
let isListening = false;

const ID = /^[\w-]{1,64}$/u;
const isDay = (date: string) => localDate(new Date(`${date}T00:00:00`)) === date;

/** Null for what is no capture. It becomes text and nothing else, whatever it says. */
function offerIn(message: unknown): Offered | null {
  const { capture } = (message ?? {}) as { capture?: Partial<Record<keyof Capture | "userId", unknown>> };
  if (typeof capture !== "object" || capture === null) {
    return null;
  }
  const { id, text, to, date, at, userId } = capture;
  const isWhole =
    typeof id === "string" &&
    ID.test(id) &&
    typeof text === "string" &&
    text.trim() !== "" &&
    !isTooLong(text) &&
    (to === "daily" || to === "task") &&
    typeof date === "string" &&
    isDay(date) &&
    typeof at === "number" &&
    Number.isFinite(at) &&
    (userId === undefined || typeof userId === "string");
  return isWhole ? { userId, capture: withDueSaid({ id, text, to, date, at }) } : null;
}

async function hear(message: unknown): Promise<void> {
  const offer = offerIn(message);
  if (offer === null) {
    console.error("안드로이드 앱이 보낸 것을 읽지 못해 받지 않습니다.");
    return;
  }
  const { id } = offer.capture;
  if (await isTaken(id)) {
    tellApp({ taken: id });
    return;
  }
  offered.set(id, offer);
  for (const listener of listeners) {
    listener();
  }
}

function listen(): void {
  if (isListening) {
    return;
  }
  isListening = true;
  onAppMessage((message) =>
    hear(message).catch((error: unknown) => console.error("안드로이드 앱이 보낸 글을 받지 못했습니다:", error)),
  );
  onAppConnected(sayOpen);
}

/** The app then hands over what it has of this 사용자. */
function sayOpen(): void {
  if (openFor !== null) {
    tellApp({ open: openFor });
  }
}

const of = (user: string): Capture[] =>
  [...offered.values()]
    .filter(({ userId }) => userId === undefined || userId === user)
    .map(({ capture }) => capture)
    .sort((a, b) => a.at - b.at);

export const androidCaptures: WaitingCaptures = {
  async waiting(userId) {
    listen();
    if (openFor !== userId) {
      openFor = userId;
      sayOpen();
    }
    return of(userId);
  },
  // Only the page the app opened is told of them.
  all: async (userId) => of(userId),
  async remove(_userId, id) {
    // Remembered before the app hears of it and lets go of its own.
    await markTaken(id);
    offered.delete(id);
    tellApp({ taken: id });
  },
  onChanged(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
