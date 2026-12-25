/**
 * Restores a backup into a new Convex backend on this machine, with the app's functions and schema on it, and compares
 * what is there afterwards. `node backup/drill.ts <backup.zip>`. The restored copy is deleted when it ends.
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { convexCli, deploy, startBackend } from "../e2e/backend.ts";
import { readSnapshot } from "./snapshot.ts";

// Ctrl-C ends the commands below, and then what they restored is deleted as after any failure.
process.on("SIGINT", () => {});

const backup = resolve(process.argv[2]);
const expected = await readSnapshot(backup);

const dir = await mkdtemp(join(tmpdir(), "zk-note-drill-"));
const backend = await startBackend();
try {
  await deploy({ ...backend, appUrl: "http://127.0.0.1" });
  await convexCli(backend, ["import", "--replace-all", "--yes", backup]);
  const again = join(dir, "restored.zip");
  await convexCli(backend, ["export", "--include-file-storage", "--path", again]);
  const restored = await readSnapshot(again);

  const tables = [...new Set([...expected.keys(), ...restored.keys()])].sort();
  const differs = (table: string) => (expected.get(table) ?? 0) !== (restored.get(table) ?? 0);
  console.table(
    tables.map((table) => ({ 표: table, 백업: expected.get(table), 되살린_것: restored.get(table), 같다: !differs(table) })),
  );
  if (tables.some(differs)) throw new Error("되살린 수가 백업과 다르다.");
  console.log("모든 표의 수가 같다.");
} finally {
  await backend.stop();
  await rm(dir, { recursive: true, force: true });
}
