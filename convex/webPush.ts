// convex/webPush.ts
//
// Sends a message to a browser through the push service it named (ADR-0048):
// Web Push (RFC 8030), encrypted for that browser alone (RFC 8291, RFC 8188)
// and signed as from this deployment (VAPID, RFC 8292). The push service
// sees where it goes, when, and how long it is kept, and not what it says.
//
// `PUSH_VAPID_KEY` is the deployment's key pair as a private JWK, which has
// the public half in it (docs/due-reminder.md). It is never logged, nor is an
// address, which is a right to send to that browser.

const encoder = new TextEncoder();
type Bytes = Uint8Array<ArrayBuffer>;

/** Where a browser is reached, as its `PushSubscription` says. The last two are base64url. */
export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface VapidKey {
  jwk: { kty: "EC"; crv: "P-256"; x: string; y: string; d: string };
  /** The uncompressed point, base64url: what a browser subscribes with. */
  publicKey: string;
}

/** `gone`: the browser no longer takes any. `later`: the push service did not take it, and may the next time. */
export type PushResult = "sent" | "gone" | "later" | "refused";

const TIMEOUT_MS = 10_000;
/** A push service lets a signature live for a day at most. */
const SIGNED_FOR_S = 12 * 60 * 60;
/** Every message is this long, so that its length tells nothing. A push service takes 4096 at least. */
const PADDED_LENGTH = 2048;
const P256_POINT_LENGTH = 65;
const AUTH_LENGTH = 16;

const PADDING = /[=]+$/u;

export function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/gu, "-")
    .replace(/\//gu, "_")
    .replace(PADDING, "");
}

export const fromBase64Url = (text: string): Bytes =>
  Uint8Array.from(atob(text.replace(/-/gu, "+").replace(/_/gu, "/")), (char) => char.charCodeAt(0));

function concat(...parts: Uint8Array[]): Bytes {
  const whole = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.length;
  }
  return whole;
}

/** The deployment's key, or null when it has none it can use: nothing is pushed then. */
export function vapidKey(): VapidKey | null {
  const text = process.env.PUSH_VAPID_KEY?.trim() ?? "";
  if (text === "") {
    return null;
  }
  try {
    const { x, y, d } = JSON.parse(text) as Record<string, string>;
    const isWhole = [x, y, d].every((part) => fromBase64Url(part).length === 32);
    if (isWhole) {
      const publicKey = toBase64Url(concat(Uint8Array.of(4), fromBase64Url(x), fromBase64Url(y)));
      return { jwk: { kty: "EC", crv: "P-256", x, y, d }, publicKey };
    }
  } catch {
    // Told of below, without what the variable holds.
  }
  console.error("PUSH_VAPID_KEY is not a private P-256 JWK");
  return null;
}

function isOnThisMachine(address = ""): boolean {
  if (!URL.canParse(address)) {
    return false;
  }
  const { protocol, hostname } = new URL(address);
  return protocol === "http:" && hostname === "127.0.0.1";
}

/**
 * Whether the backend may send to `endpoint`, which anyone logged in can
 * name. Plain HTTP is for the tests alone: to this machine, from a backend
 * that runs on it too.
 */
function isPushAddress(endpoint: string): boolean {
  if (endpoint.length > 2000 || !URL.canParse(endpoint)) {
    return false;
  }
  const { protocol, username, password } = new URL(endpoint);
  if (username !== "" || password !== "") {
    return false;
  }
  return protocol === "https:" || (isOnThisMachine(endpoint) && isOnThisMachine(process.env.CONVEX_CLOUD_URL));
}

/** Throws for a target no message could be made for, or should be sent to. */
export function checkTarget({ endpoint, p256dh, auth }: PushTarget): void {
  if (!isPushAddress(endpoint)) {
    throw new Error("Not the address of a push service");
  }
  if (fromBase64Url(p256dh).length !== P256_POINT_LENGTH || fromBase64Url(auth).length !== AUTH_LENGTH) {
    throw new Error("Not the keys of a push subscription");
  }
}

async function hkdf(salt: Bytes, secret: Bytes, info: Uint8Array, length: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  const params = { name: "HKDF", hash: "SHA-256", salt, info: concat(info) };
  return new Uint8Array(await crypto.subtle.deriveBits(params, key, length * 8));
}

/** The body of the request: `text`, which only the browser of `target` can read. */
export async function encrypt({ p256dh, auth }: PushTarget, text: string): Promise<Bytes> {
  const curve = { name: "ECDH", namedCurve: "P-256" };
  const theirs = fromBase64Url(p256dh);
  // Made for this message alone.
  const pair = (await crypto.subtle.generateKey(curve, true, ["deriveBits"])) as CryptoKeyPair;
  const ours = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  const theirKey = await crypto.subtle.importKey("raw", theirs, curve, false, []);
  const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: theirKey }, pair.privateKey, 256);

  const info = concat(encoder.encode("WebPush: info\0"), theirs, ours);
  const secret = await hkdf(fromBase64Url(auth), new Uint8Array(shared), info, 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const contentKey = await hkdf(salt, secret, encoder.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, secret, encoder.encode("Content-Encoding: nonce\0"), 12);

  // One record, which is the last: the text, a 2, and zeros.
  const plain = encoder.encode(text);
  const record = new Uint8Array(PADDED_LENGTH);
  if (plain.length >= record.length) {
    throw new Error("Too long for a push message");
  }
  record.set(plain);
  record[plain.length] = 2;
  const key = await crypto.subtle.importKey("raw", contentKey, "AES-GCM", false, ["encrypt"]);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, record));

  const recordSize = new Uint8Array(4);
  new DataView(recordSize.buffer).setUint32(0, sealed.length);
  return concat(salt, recordSize, Uint8Array.of(ours.length), ours, sealed);
}

/** Says to the push service at `endpoint` who is sending. `subject` is where its operators can turn to. */
async function authorization({ jwk, publicKey }: VapidKey, endpoint: string, subject: string): Promise<string> {
  const part = (value: object) => toBase64Url(encoder.encode(JSON.stringify(value)));
  const exp = Math.floor(Date.now() / 1000) + SIGNED_FOR_S;
  const claims = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp, sub: subject })}`;
  const algorithm = { name: "ECDSA", namedCurve: "P-256" };
  const key = await crypto.subtle.importKey("jwk", jwk, algorithm, false, ["sign"]);
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, encoder.encode(claims));
  return `vapid t=${claims}.${toBase64Url(new Uint8Array(signature))}, k=${publicKey}`;
}

/**
 * Sends `text` once. The push service keeps it for a browser it cannot reach
 * until `until`, and lets a newer one of its `topic`, up to 32 letters and
 * digits, take its place.
 */
export async function push(
  key: VapidKey,
  target: PushTarget,
  { text, topic = "due", until }: { text: string; topic?: string; until: number },
): Promise<PushResult> {
  const giveUp = new AbortController();
  const timer = setTimeout(() => giveUp.abort(), TIMEOUT_MS);
  try {
    const body = await encrypt(target, text);
    const response = await fetch(target.endpoint, {
      method: "POST",
      headers: {
        Authorization: await authorization(key, target.endpoint, process.env.SITE_URL ?? "https://zk-note.vercel.app"),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: `${Math.max(0, Math.floor((until - Date.now()) / 1000))}`,
        Topic: topic,
        // A phone at rest is woken for it: it is for a set time.
        Urgency: "high",
      },
      body,
      // Not on to an address nobody checked.
      redirect: "manual",
      signal: giveUp.signal,
    });
    if (response.ok) {
      return "sent";
    }
    if (response.status === 404 || response.status === 410) {
      return "gone";
    }
    console.error(`The push service answered ${response.status}`);
    return response.status === 429 || response.status >= 500 ? "later" : "refused";
  } catch {
    console.error("The push service could not be reached");
    // Without an answer in time it may have been taken, and must not come twice.
    return giveUp.signal.aborted ? "refused" : "later";
  } finally {
    clearTimeout(timer);
  }
}
