/**
 * Where the app is deployed, as Vercel serves it (vercel.json): the page for any path but a missing file of /assets.
 * `deploy` puts a new version in place of the old one, whose files are gone.
 */

import { cpSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join, normalize, resolve } from "node:path";
import type { Page } from "@playwright/test";
import { POST } from "../api/share.ts";
import { writeServiceWorker } from "../service-worker/plugin.ts";

const BUILD = resolve(import.meta.dirname, "../.e2e/app/client");
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
};

/** `__CONVEX_VERSION__` (vite.config.ts), as built. */
const CONVEX_VERSION = /"[0-9a-f]{16}"/gu;

/**
 * The whole app is on this device, and the page goes through the service worker. A page on its way as the worker took
 * over is left out of it for good, with no `controllerchange` to come: like the 사용자's, it is in from its next load on.
 */
export async function untilInstalled(page: Page): Promise<void> {
  const isControlled = await page.evaluate(async () => {
    const worker = (await navigator.serviceWorker.ready).active!;
    while (worker.state !== "activated") {
      await new Promise((changed) => worker.addEventListener("statechange", changed, { once: true }));
    }
    return navigator.serviceWorker.controller !== null;
  });
  if (!isControlled) {
    await page.reload();
  }
}

export class Host {
  readonly url: string;
  /** Paths asked for since the last deployment. */
  requests: string[] = [];
  /** All of every address asked for since it started, as the log of Vercel has them. */
  readonly log: string[] = [];
  readonly #server: Server;
  readonly #dir: string;
  readonly #held = new Map<string, Promise<void>>();

  private constructor(server: Server, dir: string) {
    this.#server = server;
    this.#dir = dir;
    this.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  static async start(port = 0): Promise<Host> {
    const dir = mkdtempSync(join(tmpdir(), "zk-note-host-"));
    let host: Host;
    const server = createServer(async (request, response) => {
      host.log.push(`${request.method} ${request.url}`);
      if (request.method === "POST") {
        const answer = await host.#post(request);
        response.writeHead(answer.status, Object.fromEntries(answer.headers)).end(await answer.text());
        return;
      }
      const { pathname } = new URL(request.url!, "http://host");
      await host.#held.get(pathname);
      const { status, type, body } = host.#answer(pathname);
      response.writeHead(status, { "Content-Type": type, "Cache-Control": "public, max-age=0, must-revalidate" }).end(body);
    });
    await new Promise<void>((listening) => server.listen(port, "127.0.0.1", listening));
    host = new Host(server, dir);
    host.deployFirst();
    return host;
  }

  /** The answers for `path` wait, until what this returns is called. */
  hold(path: string): () => void {
    let letThrough = () => {};
    this.#held.set(
      path,
      new Promise((through) => {
        letThrough = through;
      }),
    );
    return letThrough;
  }

  /** The version it started with, once more after `deploy`: a rollback. */
  deployFirst(): void {
    rmSync(this.#dir, { recursive: true });
    cpSync(BUILD, this.#dir, { recursive: true });
    this.requests = [];
  }

  /** Vercel takes one only where there is a function. */
  async #post(request: IncomingMessage): Promise<Response> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) {
      chunks.push(chunk as Buffer);
    }
    const headers = { "Content-Type": request.headers["content-type"] ?? "" };
    return request.url === "/api/share"
      ? await POST(new Request(`${this.url}${request.url}`, { method: "POST", headers, body: Buffer.concat(chunks) }))
      : new Response(null, { status: 405 });
  }

  #answer(path: string): { status: number; type: string; body: Buffer | string } {
    this.requests.push(path);
    const file = normalize(path === "/" ? "/index.html" : path);
    try {
      return { status: 200, type: TYPES[extname(file)] ?? "text/plain", body: readFileSync(join(this.#dir, file)) };
    } catch {
      if (path.startsWith("/assets/")) {
        return { status: 404, type: "text/plain", body: "NOT_FOUND" };
      }
      return { status: 200, type: TYPES[".html"], body: readFileSync(join(this.#dir, "index.html")) };
    }
  }

  /**
   * The same app with `version` in the name of every script, and none of the old files. `changesConvex`: `convex/`
   * changed too, and the app drops the results it kept (ADR-0026).
   */
  async deploy(version: string, { changesConvex = false } = {}): Promise<void> {
    const assets = join(this.#dir, "assets");
    const scripts = readdirSync(assets).filter((file) => file.endsWith(".js"));
    const renamed = new Map(scripts.map((file) => [file, file.replace(/(?:~\w+)?\.js$/u, `~${version}.js`)]));
    const names = new RegExp(scripts.map((file) => file.replace(/[.$]/gu, "\\$&")).join("|"), "gu");
    const rename = (text: string) => {
      const next = text.replace(names, (file) => renamed.get(file)!);
      return changesConvex ? next.replace(CONVEX_VERSION, `"${version.padEnd(16, "0")}"`) : next;
    };
    for (const [file, next] of renamed) {
      writeFileSync(join(assets, file), rename(readFileSync(join(assets, file), "utf8")));
      renameSync(join(assets, file), join(assets, next));
    }
    const page = join(this.#dir, "index.html");
    writeFileSync(page, rename(readFileSync(page, "utf8")));
    await writeServiceWorker(this.#dir, { off: false });
    this.requests = [];
  }

  /** As a build with `SERVICE_WORKER=off`. */
  async turnServiceWorkerOff(): Promise<void> {
    await writeServiceWorker(this.#dir, { off: true });
    this.requests = [];
  }

  /** A file of the deployment does not arrive. */
  lose(file: RegExp): void {
    const assets = join(this.#dir, "assets");
    for (const name of readdirSync(assets).filter((asset) => file.test(asset))) {
      rmSync(join(assets, name));
    }
  }

  async stop(): Promise<void> {
    this.#server.closeAllConnections();
    await new Promise((closed) => this.#server.close(closed));
    rmSync(this.#dir, { recursive: true, force: true });
  }
}
