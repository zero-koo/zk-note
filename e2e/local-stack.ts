/**
 * What the browser tests run against: a Convex backend on this machine with
 * the functions in `convex/`, and a production build of the app that points at
 * it. Both are new for every run. The backend and its data are gone after it;
 * the build stays in .e2e/app, and `convex/_generated` is brought up to date.
 */

import { execFile } from "node:child_process";
import { join, resolve } from "node:path";
import process from "node:process";
import { promisify } from "node:util";
import { type Backend, deploy, freePorts, startBackend } from "./backend.ts";
import { Host } from "./host.ts";

const run = promisify(execFile);
const ROOT = resolve(import.meta.dirname, "..");
const VITE = [join(ROOT, "node_modules/vite/bin/vite.js"), "--config", "e2e/vite.config.ts"];

export interface LocalStack extends Omit<Backend, "stop"> {
  appUrl: string;
  /** What the backend signs access tokens with. */
  jwtPrivateKey: string;
}

/** The stack `globalSetup` started, in a test process. */
export function localStack(): LocalStack {
  return JSON.parse(process.env.ZK_NOTE_E2E_STACK!) as LocalStack;
}

export default async function globalSetup(): Promise<() => Promise<void>> {
  let host: Host | undefined;
  const backend = await startBackend();
  const stop = async () => {
    await Promise.all([backend.stop(), host?.stop()]);
  };
  try {
    const { convexUrl, siteUrl, adminKey } = backend;
    const [appPort] = await freePorts(1);
    const appUrl = `http://127.0.0.1:${appPort}`;
    const build = run(process.execPath, [...VITE, "build"], {
      cwd: ROOT,
      env: { ...process.env, VITE_CONVEX_URL: convexUrl },
    });
    // Awaited below. Until then a failed build must not end the process before `stop` runs.
    build.catch(() => {});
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
