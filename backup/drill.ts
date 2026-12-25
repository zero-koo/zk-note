/**
 * Restores a backup into a new Convex backend on this machine, with the app's functions and schema on it, and compares
 * what is there afterwards. `node backup/drill.ts <backup.zip>`. The restored copy is deleted when it ends.
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { byCodeUnit } from "../convex/codeUnitOrder.ts";
import { convexCli, deploy, startBackend } from "../e2e/backend.ts";
import { type RowCounts, readSnapshot } from "./snapshot.ts";

const [path] = process.argv.slice(2);
if (path === undefined) {
  throw new Error("쓰는 법: node backup/drill.ts <백업.zip>");
}
const backup = resolve(path);
const expected = await readSnapshot(backup);

// However it is told to end, it deletes what it restored first.
const interrupted = new Promise<never>((_, reject) => {
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(signal, () => reject(new Error(signal)));
  }
});
interrupted.catch(() => {
  // The race below tells of it. This is for one that comes when nothing waits.
});

const backend = await startBackend();
const dir = await mkdtemp(join(tmpdir(), "zk-note-drill-"));
try {
  const restored = await Promise.race([restore(join(dir, "restored.zip")), interrupted]);
  const tables = [...new Set([...expected.keys(), ...restored.keys()])].sort(byCodeUnit);
  const differs = (table: string) => (expected.get(table) ?? 0) !== (restored.get(table) ?? 0);
  console.table(
    tables.map((table) => ({ 표: table, 백업: expected.get(table), 되살린_것: restored.get(table), 같다: !differs(table) })),
  );
  if (tables.some(differs)) {
    throw new Error("되살린 수가 백업과 다르다.");
  }
  console.log("모든 표의 수가 같다.");
} finally {
  await backend.stop();
  await rm(dir, { recursive: true, force: true });
}

/** Puts the backup on the backend, and reads back what the backend then has, through `again`. */
async function restore(again: string): Promise<RowCounts> {
  await deploy({ ...backend, appUrl: "http://127.0.0.1" });
  await convexCli(backend, ["import", "--replace-all", "--yes", backup]);
  await convexCli(backend, ["export", "--include-file-storage", "--path", again]);
  return readSnapshot(again);
}
