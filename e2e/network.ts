/**
 * The network between one browser and the backend, to be cut and brought back.
 */

import { sign } from "node:crypto";
import process from "node:process";
import type { BrowserContext, WebSocketRoute } from "@playwright/test";
import { localStack } from "./local-stack.ts";

/** How much later than it should each answer comes, to find a test that does not wait for one (docs/agents/e2e.md). */
export const LATE_MS = Number(process.env.E2E_LATE_MS ?? 0);

export class Network {
  readonly #context: BrowserContext;
  #online = true;
  /** Settles once requests get through again, which the page hears of a little earlier. */
  #restored = Promise.resolve();
  /** The open ones, with the ids of the mutations sent on each and not answered. */
  readonly #sockets = new Map<WebSocketRoute, Set<number>>();
  #tokensToExpire = 0;
  #loseNextRefusal = false;
  #stallNextTry = false;
  /** Answers waiting to be let through, or null while they pass. */
  #heldAnswers: (() => void)[] | null = null;
  #queryToHold: string | null = null;
  readonly #refusedMutations = new Set<string>();
  #lacking: string | null = null;
  /** Mutations waiting to be let through, or null while they pass. */
  #heldMutations: (() => void)[] | null = null;
  /** The mutations sent so far, by name. */
  readonly mutations: string[] = [];
  /** The queries subscribed to so far. */
  readonly queries: { name: string; args: unknown }[] = [];
  /** How many times the browser has tried to connect to the backend. */
  tries = 0;
  /** How many of them got through. */
  connections = 0;
  /** How many access tokens the backend has refused. */
  refusedTokens = 0;
  /** How many token refreshes have failed on the network. */
  failedRefreshes = 0;

  private constructor(context: BrowserContext) {
    this.#context = context;
  }

  /** How many mutations the backend has, or is about to have, whose answers have not come. */
  get unanswered(): number {
    return [...this.#sockets.values()].reduce((sum, { size }) => sum + size, 0);
  }

  /** Must be called before the browser opens the app. */
  static async of(context: BrowserContext): Promise<Network> {
    const network = new Network(context);
    await context.routeWebSocket(/\/api\/[^/]+\/sync$/u, (socket) => network.#connect(socket));
    return network;
  }

  async goOffline(): Promise<void> {
    this.#online = false;
    await this.#context.setOffline(true);
    // Being offline fails requests but leaves open sockets alone.
    await this.#dropSockets();
  }

  async goOnline(): Promise<void> {
    this.#online = true;
    this.#restored = this.#context.setOffline(false);
    await this.#restored;
  }

  /**
   * Only the backend is gone: the app's own files still load, so the page can
   * be opened anew, as the desktop app is with no network at all.
   */
  async cutBackend(): Promise<void> {
    this.#online = false;
    await this.#context.route(`${localStack().convexUrl}/**`, (route) => route.abort("internetdisconnected"));
    await this.#dropSockets();
  }

  async restoreBackend(): Promise<void> {
    await this.#context.unroute(`${localStack().convexUrl}/**`);
    this.#online = true;
  }

  /**
   * Access tokens reach the backend too late, expired though the browser sent
   * them fresh, until it has refused `count` of them. A machine that half-wakes does this, when its
   * requests get through long before its socket does.
   */
  expireNextTokens(count: number): void {
    this.#tokensToExpire = count;
  }

  /** The next refusal of a token is lost: the browser only sees the backend hang up. */
  loseNextRefusal(): void {
    this.#loseNextRefusal = true;
  }

  /** The browser's next try to connect gets no answer at all, not even that it failed. */
  stallNextTry(): void {
    this.#stallNextTry = true;
  }

  /** What the backend sends waits on its way, until `releaseAnswers`. */
  holdAnswers(): void {
    this.#heldAnswers = [];
  }

  /**
   * From the moment the browser next asks `query`, what the backend sends
   * waits, until `releaseAnswers`. What it sent before that still arrives.
   */
  holdAnswersOnceAsked(query: string): void {
    this.#queryToHold = query;
  }

  get isHoldingAnswers(): boolean {
    return this.#heldAnswers !== null;
  }

  releaseAnswers(): void {
    const held = this.#heldAnswers ?? [];
    this.#heldAnswers = null;
    for (const deliver of held) {
      deliver();
    }
  }

  /** Mutations the browser sends wait on their way, until `releaseMutations`. A page that goes meanwhile takes them with it. */
  holdMutations(): void {
    this.#heldMutations = [];
  }

  releaseMutations(): void {
    const held = this.#heldMutations ?? [];
    this.#heldMutations = null;
    for (const send of held) {
      send();
    }
  }

  /** The backend refuses `mutation` until the returned function is called: it arrives without what it needs. */
  refuse(mutation: string): () => void {
    this.#refusedMutations.add(mutation);
    return () => this.#refusedMutations.delete(mutation);
  }

  /** The backend is one from before it had the functions of `file`, such as "habits". Said before the browser opens the app. */
  lack(file: string): void {
    this.#lacking = file;
  }

  /** Token refreshes fail on the network, while the socket still connects. */
  async failRefreshes(): Promise<void> {
    await this.#context.route("**/api/action", async (route) => {
      await route.abort("internetdisconnected");
      this.failedRefreshes += 1;
    });
  }

  async allowRefreshes(): Promise<void> {
    await this.#context.unroute("**/api/action");
  }

  async #connect(socket: WebSocketRoute): Promise<void> {
    this.tries += 1;
    if (this.#stallNextTry) {
      this.#stallNextTry = false;
      return new Promise(() => {});
    }
    if (!this.#online) {
      return socket.close();
    }
    await this.#restored;
    this.connections += 1;
    const unanswered = new Set<number>();
    this.#sockets.set(socket, unanswered);
    const server = socket.connectToServer();
    let sent = Promise.resolve();
    let sentExpiredToken = false;
    socket.onMessage((asked) => {
      const message = this.#lacking === null ? asked : String(asked).replaceAll(`"${this.#lacking}:`, '"lacking:');
      const parsed = JSON.parse(message.toString());
      if (parsed.type === "Mutation") {
        this.mutations.push(parsed.udfPath);
        unanswered.add(parsed.requestId);
      }
      for (const { udfPath, args } of parsed.modifications ?? []) {
        if (udfPath !== undefined) {
          this.queries.push({ name: udfPath, args: args[0] });
        }
      }
      if (this.#queryToHold !== null && asks(parsed, this.#queryToHold)) {
        this.#queryToHold = null;
        this.holdAnswers();
      }
      sent = sent.then(async () => {
        // The backend hangs up on an expired token without reading what comes
        // behind it. On Linux, bytes left unread reset the connection, which
        // can lose the refusal on its way to the browser.
        if (sentExpiredToken) {
          return;
        }
        const expiredMessage = await this.#expireOnItsWay(message);
        const isRefused = parsed.type === "Mutation" && this.#refusedMutations.has(parsed.udfPath);
        const send = () => server.send(expiredMessage ?? (isRefused ? JSON.stringify({ ...parsed, args: [{}] }) : message));
        if (parsed.type === "Mutation" && this.#heldMutations) {
          this.#heldMutations.push(() => this.#sockets.has(socket) && send());
        } else {
          send();
        }
        sentExpiredToken = expiredMessage !== null;
      });
    });
    const answer = (message: string | Buffer) => {
      const { type, requestId } = JSON.parse(message.toString());
      if (type === "AuthError") {
        this.refusedTokens += 1;
        if (this.#tokensToExpire > 0) {
          this.#tokensToExpire -= 1;
        }
        if (this.#loseNextRefusal) {
          this.#loseNextRefusal = false;
          return;
        }
      }
      const deliver = () => {
        if (type === "MutationResponse") {
          unanswered.delete(requestId);
        }
        socket.send(message);
      };
      if (this.#heldAnswers) {
        this.#heldAnswers.push(deliver);
      } else {
        deliver();
      }
    };
    if (LATE_MS > 0) {
      // Timers of the same length go off in the order they were set.
      server.onMessage((message) => setTimeout(() => this.#sockets.has(socket) && answer(message), LATE_MS));
      server.onClose((code, reason) => setTimeout(() => socket.close({ code, reason }), LATE_MS));
    } else {
      server.onMessage(answer);
    }
    socket.onClose(() => {
      this.#sockets.delete(socket);
      void server.close();
    });
  }

  /** `message` with its token expired, or null when it has none to expire. */
  async #expireOnItsWay(message: string | Buffer): Promise<string | null> {
    if (this.#tokensToExpire === 0) {
      return null;
    }
    const parsed = JSON.parse(message.toString());
    if (parsed.type !== "Authenticate" || parsed.tokenType !== "User") {
      return null;
    }
    // Tokens are dated to the second: one issued in the same second as this
    // would be the same token, and the client would take it for no answer.
    const nextSecond = (claimsOf(parsed.value).iat + 1) * 1000;
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, nextSecond - Date.now())));
    return JSON.stringify({ ...parsed, value: expired(parsed.value) });
  }

  async #dropSockets(): Promise<void> {
    await Promise.all([...this.#sockets.keys()].map((socket) => socket.close()));
    this.#sockets.clear();
  }
}

function asks(message: { modifications?: { udfPath?: string }[] }, query: string): boolean {
  return message.modifications?.some((change) => change.udfPath === query) ?? false;
}

/** The same access token as issued so long ago that it has expired. */
function expired(token: string): string {
  const [header] = token.split(".");
  const claims = claimsOf(token);
  const age = claims.exp - claims.iat + 60;
  const aged = Buffer.from(JSON.stringify({ ...claims, iat: claims.iat - age, exp: claims.exp - age })).toString("base64url");
  const signature = sign("RSA-SHA256", Buffer.from(`${header}.${aged}`), localStack().jwtPrivateKey);
  return `${header}.${aged}.${signature.toString("base64url")}`;
}

function claimsOf(token: string): { iat: number; exp: number } {
  return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
}
