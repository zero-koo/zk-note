/** A Convex backend on this machine, new each time. The browser tests and `backup/drill.ts` run against it. */

import { type ChildProcess, execFile, spawn } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { type AddressInfo, createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { promisify } from "node:util";

const run = promisify(execFile);
const ROOT = resolve(import.meta.dirname, "..");
const CONVEX = join(ROOT, "node_modules/convex/bin/main.js");
const INSTANCE = "zk-note-e2e";

/** CI caches the binary under this file's hash, so a new version is fetched once. */
const BACKEND_VERSION = "precompiled-2026-12-21-26984c6";

export interface Backend {
  convexUrl: string;
  /** Where the backend serves its HTTP actions, `/mcp` among them. */
  siteUrl: string;
  /** Opens the backend's internal functions. Made for one run, by its own backend. */
  adminKey: string;
  /** Its data goes with it. */
  stop: () => Promise<void>;
}

type Admin = Pick<Backend, "convexUrl" | "adminKey">;

/** Starts a backend with nothing on it. */
export async function startBackend(): Promise<Backend> {
  const binary = await backendBinary();
  const [cloudPort, sitePort] = await freePorts(2);
  const convexUrl = `http://127.0.0.1:${cloudPort}`;
  const secret = randomBytes(32).toString("hex");
  const credentials = ["--instance-name", INSTANCE, "--instance-secret", secret];
  const { stdout } = await run(binary, ["keygen", "admin-key", ...credentials]);
  const dataDir = await mkdtemp(join(tmpdir(), "zk-note-e2e-"));
  const child = spawn(
    binary,
    [
      ...["--interface", "127.0.0.1", "--port", `${cloudPort}`, "--site-proxy-port", `${sitePort}`],
      ...credentials,
      ...["--disable-beacon", "--local-storage", join(dataDir, "files"), join(dataDir, "db.sqlite3")],
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  const stop = async () => {
    await stopChild(child);
    await rm(dataDir, { recursive: true, force: true });
  };
  try {
    await untilAnswered(`${convexUrl}/instance_name`, child);
  } catch (error) {
    await stop();
    throw error;
  }
  return { convexUrl, siteUrl: `http://127.0.0.1:${sitePort}`, adminKey: stdout.trim(), stop };
}

/** Puts `convex/` on the backend, with what `npx @convex-dev/auth` would set. Returns the signing key. */
export async function deploy({ convexUrl, adminKey, appUrl }: Admin & { appUrl: string }) {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwtPrivateKey = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const variables = {
    SITE_URL: appUrl,
    JWT_PRIVATE_KEY: jwtPrivateKey,
    JWKS: JSON.stringify({ keys: [{ use: "sig", ...publicKey.export({ format: "jwk" }) }] }),
  };
  await setVariables({ convexUrl, adminKey }, variables);

  // It also writes `convex/_generated`, which CI then compares with what is committed.
  await convexCli({ convexUrl, adminKey }, ["deploy", "--typecheck", "disable"]);
  return jwtPrivateKey;
}

/** Runs the Convex CLI on the backend, whichever deployment .env.local names. */
export async function convexCli({ convexUrl, adminKey }: Admin, args: string[]): Promise<void> {
  await run(process.execPath, [CONVEX, ...args], {
    cwd: ROOT,
    env: {
      ...process.env,
      // Empty rather than left out: the CLI fills in what is missing from
      // .env.local, which names the dev deployment.
      CONVEX_DEPLOYMENT: "",
      CONVEX_DEPLOY_KEY: "",
      CONVEX_DEPLOYMENT_TOKEN: "",
      CONVEX_SELF_HOSTED_URL: convexUrl,
      CONVEX_SELF_HOSTED_ADMIN_KEY: adminKey,
    },
  });
}

/**
 * Sets the backend's environment variables. A test calls `setBackendVariables` instead.
 * The backend refuses all but one of the changes made at once, whichever variables they are, so those are sent again.
 */
export async function setVariables({ convexUrl, adminKey }: Admin, variables: Record<string, string>): Promise<void> {
  while (true) {
    const response = await fetch(`${convexUrl}/api/update_environment_variables`, {
      method: "POST",
      headers: { Authorization: `Convex ${adminKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ changes: Object.entries(variables).map(([name, value]) => ({ name, value })) }),
    });
    if (response.ok) {
      return;
    }
    const answer = await response.text();
    if (!answer.includes("OptimisticConcurrencyControlFailure")) {
      throw new Error(`Could not set the backend's variables: ${answer}`);
    }
  }
}

/** The backend's binary, from where the Convex CLI keeps the ones it downloads. */
async function backendBinary(): Promise<string> {
  const dir = join(homedir(), ".cache/convex/binaries", BACKEND_VERSION);
  const binary = join(dir, "convex-local-backend");
  if (existsSync(binary)) {
    return binary;
  }

  const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
  const os = process.platform === "darwin" ? "apple-darwin" : "unknown-linux-gnu";
  const url = `https://github.com/get-convex/convex-backend/releases/download/${BACKEND_VERSION}/convex-local-backend-${arch}-${os}.zip`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${url} answered ${response.status}`);
  }
  await mkdir(dir, { recursive: true });
  const partial = await mkdtemp(join(dir, "partial-"));
  await writeFile(join(partial, "backend.zip"), Buffer.from(await response.arrayBuffer()));
  await run("unzip", ["-q", "backend.zip"], { cwd: partial });
  await run("chmod", ["+x", "convex-local-backend"], { cwd: partial });
  await rename(join(partial, "convex-local-backend"), binary);
  await rm(partial, { recursive: true });
  return binary;
}

export async function freePorts(count: number): Promise<number[]> {
  const servers = await Promise.all(
    Array.from({ length: count }, async () => {
      const server = createServer();
      await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
      return server;
    }),
  );
  const ports = servers.map((server) => (server.address() as AddressInfo).port);
  await Promise.all(servers.map((server) => new Promise((closed) => server.close(closed))));
  return ports;
}

/** Waits for `server` to answer at `url`. Fails with what it logged when it stops or stays silent. */
async function untilAnswered(url: string, server: ChildProcess): Promise<void> {
  let log = "";
  server.stderr!.on("data", (chunk) => {
    log = (log + chunk).slice(-4000);
  });
  const giveUpAt = Date.now() + 30_000;
  while (true) {
    const ok = await fetch(url).then(
      (response) => response.ok,
      () => false,
    );
    if (ok) {
      return;
    }
    if (server.exitCode !== null || Date.now() > giveUpAt) {
      throw new Error(`Nothing answers at ${url}:\n${log}`);
    }
    await new Promise((passed) => setTimeout(passed, 100));
  }
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  const exited = new Promise((stopped) => child.once("exit", stopped));
  child.kill();
  await exited;
}
