/**
 * Keeps a copy of the prod deployment, its stored files too, for each day this Mac is on (ADR-0044). launchd starts it
 * every hour from the folder `install.ts` made, so it uses nothing but Node and the Convex CLI that are there.
 */

import { execFile } from "node:child_process";
import { chmod, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { setTimeout as wait } from "node:timers/promises";
import { promisify } from "node:util";
import { readSnapshot } from "./snapshot.ts";

const run = promisify(execFile);

const PROD = "dependable-dragon-182";
const DAYS_KEPT = 14;
const PARTIAL = "partial.zip";

/** A Mac that has just woken up may not be online yet. */
const RETRY_AFTER_MS = [60_000, 300_000];

const fileOf = (day: string) => `prod-${day}.zip`;
const BACKUP_FILE = /^prod-(?<day>\d{4}-\d{2}-\d{2})\.zip$/u;
const dayOf = (file: string) => BACKUP_FILE.exec(file)?.[1];
const daysIn = (files: string[]) => files.flatMap((file) => dayOf(file) ?? []).sort();

/** The days to let go of: all but the last 14 there are, and the first of every month. */
export function outdated(days: string[]): string[] {
  const month = (day?: string) => day?.slice(0, 7);
  return days.slice(0, -DAYS_KEPT).filter((day, i) => month(day) === month(days[i - 1]));
}

export interface Job {
  /** Where the backups are. The job deletes here, and only what it named. */
  folder: string;
  /** The date where the Mac is, as `2026-12-25`. */
  today: string;
  exportTo: (zip: string) => Promise<void>;
  retryAfterMs?: number[];
}

/** Makes the backup of `today` unless there is one. Says what it did, if anything. */
export async function backUp({ folder, today, exportTo, retryAfterMs = RETRY_AFTER_MS }: Job): Promise<string | undefined> {
  await mkdir(folder, { recursive: true });
  await chmod(folder, 0o700);
  if ((await readdir(folder)).includes(fileOf(today))) {
    return;
  }

  const partial = join(folder, PARTIAL);
  const attempt = async () => {
    await rm(partial, { force: true });
    await exportTo(partial);
    return readSnapshot(partial);
  };
  let made = attempt();
  for (const ms of retryAfterMs) {
    made = made.catch(async () => {
      await wait(ms);
      return attempt();
    });
  }
  const rows = await made.catch(async (error) => {
    await rm(partial, { force: true });
    throw error;
  });

  const { size } = await stat(partial);
  await rename(partial, join(folder, fileOf(today)));
  const old = outdated(daysIn(await readdir(folder)));
  for (const day of old) {
    await rm(join(folder, fileOf(day)));
  }

  const counts = [...rows].map(([table, count]) => `${table} ${count}`).join(", ");
  return `${fileOf(today)} ${size}바이트. 지운 것: ${old.join(", ") || "없음"}. 표마다의 수: ${counts}`;
}

/** Tells of a failure on the screen, once a day: the next hour tries again. */
async function tell(folder: string, today: string): Promise<void> {
  const told = join(import.meta.dirname, "told-on");
  if ((await readFile(told, "utf8").catch(() => "")) === today) {
    return;
  }
  const last = daysIn(await readdir(folder).catch(() => [])).at(-1);
  const message = `마지막 백업: ${last ?? "없음"}. 한 시간마다 다시 합니다. 까닭은 backup.log 에 있습니다.`;
  const script = `display notification ${JSON.stringify(message)} with title "ZK-Note 를 백업하지 못했습니다"`;
  await run("osascript", ["-e", script]);
  await writeFile(told, today);
}

if (import.meta.main) {
  process.umask(0o077);
  const folder = join(homedir(), "zk-note-backups/daily");
  const now = new Date();
  // Swedish writes a date as ISO 8601 does.
  const today = now.toLocaleDateString("sv-SE");
  const cli = join(import.meta.dirname, "node_modules/convex/bin/main.js");
  const exportTo = async (zip: string) => {
    const args = [cli, "export", "--deployment", PROD, "--include-file-storage", "--path", zip];
    await run(process.execPath, args, { cwd: import.meta.dirname, timeout: 30 * 60_000 });
  };
  try {
    const done = await backUp({ folder, today, exportTo });
    if (done !== undefined) {
      console.log(`${now.toLocaleString("sv-SE")} ${done}`);
    }
  } catch (error) {
    console.error(`${now.toLocaleString("sv-SE")} 백업하지 못했다.`, error);
    process.exitCode = 1;
    await tell(folder, today);
  }
}
