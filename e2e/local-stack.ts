/**
 * What the browser tests run against: a Convex backend on this machine with
 * the functions in `convex/`, and a production build of the app that points at
 * it. Both are new for every run. The backend and its data are gone after it;
 * the build stays in .e2e/app, and `convex/_generated` is brought up to date.
 */

import { execFile, spawn, type ChildProcess } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { Host } from "./host";

const run = promisify(execFile);
const ROOT = resolve(import.meta.dirname, "..");
const VITE = [join(ROOT, "node_modules/vite/bin/vite.js"), "--config", "e2e/vite.config.ts"];
const CONVEX = join(ROOT, "node_modules/convex/bin/main.js");
const INSTANCE = "zk-note-e2e";

/** CI caches the binary under this file's hash, so a new version is fetched once. */
const BACKEND_VERSION = "precompiled-2026-12-21-26984c6";

export interface LocalStack {
  appUrl: string;
  convexUrl: string;
  /** Where the backend serves its HTTP actions, `/mcp` among them. */
  siteUrl: string;
  /** Opens the backend's internal functions. Made for one run, by its own backend. */
  adminKey: string;
  /** What the backend signs access tokens with. */
  jwtPrivateKey: string;
}

/** The stack `globalSetup` started, in a test process. */
export function localStack(): LocalStack {
  return JSON.parse(process.env.ZK_NOTE_E2E_STACK!) as LocalStack;
}

export default async function globalSetup(): Promise<() => Promise<void>> {
  const children: ChildProcess[] = [];
  let host: Host | undefined;
  const dataDir = await mkdtemp(join(tmpdir(), "zk-note-e2e-"));
  const stop = async () => {
    await Promise.all([...children.map(stopChild), host?.stop()]);
    await rm(dataDir, { recursive: true, force: true });
  };
  try {
    const [cloudPort, sitePort, appPort] = await freePorts(3);
    const convexUrl = `http://127.0.0.1:${cloudPort}`;
    const siteUrl = `http://127.0.0.1:${sitePort}`;
    const appUrl = `http://127.0.0.1:${appPort}`;
    const build = run(process.execPath, [...VITE, "build"], {
      cwd: ROOT,
      env: { ...process.env, VITE_CONVEX_URL: convexUrl },
    });
    // Awaited below. Until then a failed build must not end the process before `stop` runs.
    build.catch(() => {});

    const backend = await backendBinary();
    const secret = randomBytes(32).toString("hex");
    const credentials = ["--instance-name", INSTANCE, "--instance-secret", secret];
    const { stdout } = await run(backend, ["keygen", "admin-key", ...credentials]);
    const adminKey = stdout.trim();
    const backendProcess = spawn(
      backend,
      [
        ...["--interface", "127.0.0.1", "--port", `${cloudPort}`, "--site-proxy-port", `${sitePort}`],
        ...credentials,
        ...["--disable-beacon", "--local-storage", join(dataDir, "files"), join(dataDir, "db.sqlite3")],
      ],
      { stdio: ["ignore", "ignore", "pipe"] },
    );
    children.push(backendProcess);
    await untilAnswered(`${convexUrl}/instance_name`, backendProcess);
    const jwtPrivateKey = await deploy({ convexUrl, adminKey, appUrl });

    await build;
    host = await Host.start(appPort);
    process.env.ZK_NOTE_E2E_STACK = JSON.stringify({
      appUrl,
      convexUrl,
      siteUrl,
      adminKey,
      jwtPrivateKey,
    } satisfies LocalStack);
    return stop;
  } catch (error) {
    await stop();
    throw error;
  }
}

/** Puts `convex/` on the backend, with what `npx @convex-dev/auth` would set. Returns the signing key. */
async function deploy({ convexUrl, adminKey, appUrl }: Pick<LocalStack, "convexUrl" | "adminKey" | "appUrl">) {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwtPrivateKey = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const variables = {
    SITE_URL: appUrl,
    JWT_PRIVATE_KEY: jwtPrivateKey,
    JWKS: JSON.stringify({ keys: [{ use: "sig", ...publicKey.export({ format: "jwk" }) }] }),
  };
  await setVariables({ convexUrl, adminKey }, variables);

  // It also writes `convex/_generated`, which CI then compares with what is committed.
  await run(process.execPath, [CONVEX, "deploy", "--typecheck", "disable"], {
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
  return jwtPrivateKey;
}

/** Sets the backend's environment variables. Every test sees them: only one file may set each. */
export async function setVariables(
  { convexUrl, adminKey }: Pick<LocalStack, "convexUrl" | "adminKey">,
  variables: Record<string, string>,
): Promise<void> {
  const response = await fetch(`${convexUrl}/api/update_environment_variables`, {
    method: "POST",
    headers: { Authorization: `Convex ${adminKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ changes: Object.entries(variables).map(([name, value]) => ({ name, value })) }),
  });
  if (!response.ok) throw new Error(`Could not set the backend's variables: ${await response.text()}`);
}

/** The backend's binary, from where the Convex CLI keeps the ones it downloads. */
async function backendBinary(): Promise<string> {
  const dir = join(homedir(), ".cache/convex/binaries", BACKEND_VERSION);
  const binary = join(dir, "convex-local-backend");
  if (existsSync(binary)) return binary;

  const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
  const os = process.platform === "darwin" ? "apple-darwin" : "unknown-linux-gnu";
  const url = `https://github.com/get-convex/convex-backend/releases/download/${BACKEND_VERSION}/convex-local-backend-${arch}-${os}.zip`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  await mkdir(dir, { recursive: true });
  const partial = await mkdtemp(join(dir, "partial-"));
  await writeFile(join(partial, "backend.zip"), Buffer.from(await response.arrayBuffer()));
  await run("unzip", ["-q", "backend.zip"], { cwd: partial });
  await run("chmod", ["+x", "convex-local-backend"], { cwd: partial });
  await rename(join(partial, "convex-local-backend"), binary);
  await rm(partial, { recursive: true });
  return binary;
}

async function freePorts(count: number): Promise<number[]> {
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
  server.stderr!.on("data", (chunk) => (log = (log + chunk).slice(-4_000)));
  const giveUpAt = Date.now() + 30_000;
  for (;;) {
    const ok = await fetch(url).then(
      (response) => response.ok,
      () => false,
    );
    if (ok) return;
    if (server.exitCode !== null || Date.now() > giveUpAt) throw new Error(`Nothing answers at ${url}:\n${log}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  child.kill();
  await exited;
}
