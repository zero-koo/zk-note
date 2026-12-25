/**
 * A browser as a push service sees it: an address, and the keys to read what
 * comes there. Named like a test for the same reason as fixtures.test.ts, and
 * the browser tests use it too. The reading is written from RFC 8291 and RFC 8188, apart
 * from webPush.ts.
 */
import type { PushTarget } from "./webPush.ts";

const CURVE = { name: "ECDH", namedCurve: "P-256" };
const encoder = new TextEncoder();
const toText = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

/** What `PUSH_VAPID_KEY` holds, made for one test. */
export async function newVapidKey(): Promise<string> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  return JSON.stringify(await crypto.subtle.exportKey("jwk", (pair as CryptoKeyPair).privateKey));
}

export interface Browser {
  target: PushTarget;
  /** What the body of a push says. Rejects for one that is for another browser. */
  read: (body: Uint8Array) => Promise<string>;
}

export async function browser(endpoint: string): Promise<Browser> {
  const pair = (await crypto.subtle.generateKey(CURVE, true, ["deriveBits"])) as CryptoKeyPair;
  const own = (await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer;
  return browserWith(endpoint, pair.privateKey, new Uint8Array(own), crypto.getRandomValues(new Uint8Array(16)));
}

export function browserWith(endpoint: string, privateKey: CryptoKey, own: Uint8Array, auth: Uint8Array): Browser {
  const derive = async (secret: ArrayBuffer, salt: Uint8Array, info: Uint8Array[], bytes: number) => {
    const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
    const joined = Uint8Array.from(info.flatMap((part) => [...part]));
    const params = { name: "HKDF", hash: "SHA-256", salt: Uint8Array.from(salt), info: joined };
    return crypto.subtle.deriveBits(params, key, bytes * 8);
  };

  return {
    target: { endpoint, p256dh: toText(own), auth: toText(auth) },
    async read(body) {
      const [salt, sender, sealed] = [body.slice(0, 16), body.slice(21, 86), body.slice(86)];
      const senderKey = await crypto.subtle.importKey("raw", sender, CURVE, false, []);
      const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: senderKey }, privateKey, 256);
      const info = [encoder.encode("WebPush: info\0"), own, sender];
      const secret = await derive(shared, auth, info, 32);
      const contentKey = await derive(secret, salt, [encoder.encode("Content-Encoding: aes128gcm\0")], 16);
      const iv = await derive(secret, salt, [encoder.encode("Content-Encoding: nonce\0")], 12);
      const key = await crypto.subtle.importKey("raw", contentKey, "AES-GCM", false, ["decrypt"]);
      const record = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, sealed));
      return new TextDecoder().decode(record.slice(0, record.lastIndexOf(2)));
    },
  };
}
