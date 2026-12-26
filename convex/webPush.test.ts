/** A push message is read by the browser it is for, and says nothing to the service that carries it (ADR-0048). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Browser, browser, browserWith, newVapidKey } from "./push.fixtures.test.ts";
import { checkTarget, encrypt, fromBase64Url, push, vapidKey } from "./webPush.ts";

const TEXT = JSON.stringify({ title: "오늘 마감 1개", body: "여권 갱신" });
let phone: Browser;

beforeEach(async () => {
  vi.stubEnv("PUSH_VAPID_KEY", await newVapidKey());
  vi.stubEnv("SITE_URL", "https://app.example");
  phone = await browser("https://push.example/send/1");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("encrypt", () => {
  it("is read here as RFC 8291 has it: its example (section 5)", async () => {
    const [x, y] = ["JXGyvs3942BVGq8e0PTNNmwRzr5VX4m8t7GGpTM5FzE", "aOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"];
    const d = "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94";
    const curve = { name: "ECDH", namedCurve: "P-256" };
    const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x, y, d }, curve, false, ["deriveBits"]);
    const own = Uint8Array.of(4, ...fromBase64Url(x), ...fromBase64Url(y));
    const example = browserWith("https://push.example", key, own, fromBase64Url("BTBZMqHH6r4Tts7J_aSIgg"));
    const body =
      "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN";
    expect(await example.read(fromBase64Url(body))).toBe("When I grow up, I want to be a watermelon");
  });

  it("can be read by that browser alone", async () => {
    const body = await encrypt(phone.target, TEXT);
    expect(await phone.read(body)).toBe(TEXT);
    const other = await browser("https://push.example/send/2");
    await expect(other.read(body)).rejects.toThrow();
  });

  it("is as long whatever it says, and never the same twice", async () => {
    const [short, long, again] = await Promise.all(["a", TEXT, TEXT].map((text) => encrypt(phone.target, text)));
    expect(short.length).toBe(long.length);
    expect(long.length).toBeLessThanOrEqual(4096);
    expect([...long]).not.toEqual([...again]);
  });
});

describe("vapidKey", () => {
  it("is none without one, or with one that is broken, and says so without its value", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("PUSH_VAPID_KEY", "");
    expect(vapidKey()).toBeNull();
    expect(logged).not.toHaveBeenCalled();
    for (const broken of ["secret", "{}", '{"x":"secret","y":"secret","d":"secret"}']) {
      vi.stubEnv("PUSH_VAPID_KEY", broken);
      expect(vapidKey()).toBeNull();
    }
    expect(JSON.stringify(logged.mock.calls)).not.toContain("secret");
    logged.mockRestore();
  });
});

describe("push", () => {
  const until = () => Date.now() + 60 * 60 * 1000;
  const answer = (status: number) => {
    const fetched = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, { status }));
    vi.stubGlobal("fetch", fetched);
    return fetched;
  };

  it("signs for that push service with the key the browser subscribed with", async () => {
    const fetched = answer(201);
    expect(await push(vapidKey()!, phone.target, { text: TEXT, until: until() })).toBe("sent");
    const [url, init] = fetched.mock.calls[0];
    const headers = init.headers as Record<string, string>;
    expect(url).toBe("https://push.example/send/1");
    expect(headers).toMatchObject({ "Content-Encoding": "aes128gcm", Topic: "due" });
    expect(Number(headers.TTL)).toBeGreaterThan(3590);

    const [, token, publicKey] = /^vapid t=(?<token>.+), k=(?<publicKey>.+)$/u.exec(headers.Authorization)!;
    expect(publicKey).toBe(vapidKey()!.publicKey);
    const [head, claims, signature] = token.split(".");
    const bytes = (text: string) => Uint8Array.from(Buffer.from(text, "base64url"));
    const said = JSON.parse(new TextDecoder().decode(bytes(claims)));
    expect(said).toMatchObject({ aud: "https://push.example", sub: "https://app.example" });
    expect(said.exp * 1000 - Date.now()).toBeLessThan(24 * 60 * 60 * 1000);
    const algorithm = { name: "ECDSA", namedCurve: "P-256" };
    const key = await crypto.subtle.importKey("raw", bytes(publicKey), algorithm, false, ["verify"]);
    const signed = new TextEncoder().encode(`${head}.${claims}`);
    expect(await crypto.subtle.verify({ ...algorithm, hash: "SHA-256" }, key, bytes(signature), signed)).toBe(true);
  });

  it.each([
    [404, "gone"],
    [410, "gone"],
    [429, "later"],
    [503, "later"],
    [403, "refused"],
    [307, "refused"],
  ])("takes %i as %s", async (status, result) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    answer(status);
    expect(await push(vapidKey()!, phone.target, { text: TEXT, until: until() })).toBe(result);
  });

  it("does not follow a push service to another address", async () => {
    const asked = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, { status: 201 }));
    vi.stubGlobal("fetch", asked);
    await push(vapidKey()!, phone.target, { text: TEXT, until: until() });
    expect(asked.mock.calls[0]![1].redirect).toBe("manual");
  });

  it("does not try again what may have been taken: a push service that did not answer in time", async () => {
    vi.useFakeTimers();
    const asked = new Promise<void>((resolve) => {
      vi.stubGlobal("fetch", (_url: string, { signal }: RequestInit) => {
        resolve();
        return new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason)));
      });
    });
    const silent = await browser("https://push.example/phone");
    const result = push(vapidKey()!, silent.target, { text: TEXT, until: until() });
    await asked;
    await vi.runAllTimersAsync();
    expect(await result).toBe("refused");
    vi.useRealTimers();
  });

  it("logs neither the address nor the text when it cannot be reached", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", async (url: string) => Promise.reject(new Error(`no route to ${url}`)));
    expect(await push(vapidKey()!, phone.target, { text: TEXT, until: until() })).toBe("later");
    expect(JSON.stringify(logged.mock.calls)).not.toMatch(/push\.example|여권/u);
  });
});

describe("checkTarget", () => {
  it("refuses what no message could be made for", () => {
    expect(() => checkTarget(phone.target)).not.toThrow();
    expect(() => checkTarget({ ...phone.target, endpoint: "push" })).toThrow();
    expect(() => checkTarget({ ...phone.target, auth: "abc" })).toThrow();
    expect(() => checkTarget({ ...phone.target, p256dh: phone.target.auth })).toThrow();
  });

  it.each([
    "http://push.example/phone",
    "http://127.0.0.1:3210/phone",
    "http://localhost/phone",
    "ftp://push.example/phone",
    "https://me@push.example/phone",
    "https://me:secret@push.example/phone",
    "https://:secret@push.example/phone",
  ])("refuses an address that is not a push service's: %s", (endpoint) => {
    vi.stubEnv("CONVEX_CLOUD_URL", "https://some-animal-1.convex.cloud");
    expect(() => checkTarget({ ...phone.target, endpoint })).toThrow("Not the address");
  });

  it("on this machine takes the push service of the tests, and no other without https", () => {
    vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3210");
    const check = (endpoint: string) => () => checkTarget({ ...phone.target, endpoint });
    expect(check("http://127.0.0.1:4000/phone")).not.toThrow();
    expect(check("http://push.example/phone")).toThrow("Not the address");
    expect(check("http://127.0.0.1@push.example/phone")).toThrow("Not the address");
    expect(check("http://me@127.0.0.1:4000/phone")).toThrow("Not the address");
  });
});
