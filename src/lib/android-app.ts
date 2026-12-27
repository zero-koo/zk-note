/**
 * The line to the Android app, which opens this page in Chrome without its address bar (ADR-0057). Chrome hands the page
 * a port for as long as the page is there, and names who is on the other end.
 *
 * The app says `{ capture }`, and the page `{ open: userId }` once it knows whose it is, and `{ taken: id }`.
 */

import { useSyncExternalStore } from "react";

/** For a script in <head>: Chrome may hand over the port before the app's own code is there. */
export const KEEP_ANDROID_PORT =
  'addEventListener("message",(e)=>{if(e.origin.startsWith("android-app://"))window.androidMessage=e})';

type Hear = (message: unknown) => void;

let port: MessagePort | null = null;
let isListening = false;
const hearers = new Set<Hear>();
const watchers = new Set<() => void>();

/**
 * Chrome says this only of an app that the site has said is its own (`assetlinks.json`), so there is no need to know
 * which. An older one puts the name of the app after it.
 */
function isFromApp({ origin, ports }: MessageEvent): boolean {
  const own = `android-app://${location.hostname}`;
  return (origin === own || origin.startsWith(`${own}/`)) && ports.length === 1;
}

function connect(event: MessageEvent): void {
  if (!isFromApp(event)) {
    return;
  }
  [port] = event.ports;
  port.onmessage = ({ data }: MessageEvent) => {
    const message = parsed(data);
    for (const hear of hearers) {
      hear(message);
    }
  };
  for (const watch of watchers) {
    watch();
  }
}

function parsed(data: unknown): unknown {
  try {
    return typeof data === "string" ? JSON.parse(data) : null;
  } catch {
    return null;
  }
}

function listen(): void {
  if (isListening) {
    return;
  }
  isListening = true;
  const { androidMessage: before } = globalThis as { androidMessage?: MessageEvent };
  if (before) {
    connect(before);
  }
  globalThis.addEventListener("message", connect);
}

/** Nothing where no app is on the line. */
export const tellApp = (message: { open: string } | { taken: string }): void => port?.postMessage(JSON.stringify(message));

/** What the app says is not to be trusted to have any shape. */
export function onAppMessage(hear: Hear): () => void {
  listen();
  hearers.add(hear);
  return () => hearers.delete(hear);
}

/** When the app is on the line, or on another: one that was closed and opened again has a new one. */
export function onAppConnected(watch: () => void): () => void {
  listen();
  watchers.add(watch);
  return () => watchers.delete(watch);
}

export const useIsInAndroidApp = (): boolean =>
  useSyncExternalStore(
    onAppConnected,
    () => port !== null,
    () => false,
  );
