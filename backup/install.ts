/**
 * Has launchd run `daily.ts` on this Mac (docs/backup.md). It copies there all that the job needs, so the job goes on
 * when this checkout or the Node that ran this is gone. Run it again to bring the job up to date.
 */

import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  constants,
  copyFileSync,
  cpSync,
  mkdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { setTimeout as wait } from "node:timers/promises";

const LABEL = "com.zerokoo.zk-note.backup";
const HOME = join(homedir(), "Library/Application Support/zk-note-backup");
const JOB = join(HOME, "job");
const LOG = join(HOME, "backup.log");
const PLIST = join(homedir(), `Library/LaunchAgents/${LABEL}.plist`);
const uid = process.getuid?.();
if (uid === undefined) {
  throw new Error("launchd 가 있는 macOS 에서만 돈다.");
}
const DOMAIN = `gui/${uid}`;

mkdirSync(HOME, { recursive: true });
chmodSync(HOME, 0o700);

// The job that is there goes on until all of the new one is.
const next = join(HOME, "next");
rmSync(next, { recursive: true, force: true });
mkdirSync(next);
copyFileSync(process.execPath, join(next, "node"), constants.COPYFILE_FICLONE);
for (const file of ["daily.ts", "snapshot.ts"]) {
  copyFileSync(join(import.meta.dirname, file), join(next, file));
}

const modules = join(next, "node_modules");
const convex = realpathSync(join(import.meta.dirname, "../node_modules/convex"));
const { version, dependencies } = createRequire(import.meta.url)(join(convex, "package.json")) as {
  version: string;
  dependencies: Record<string, string>;
};
for (const file of ["package.json", "bin", "dist/cli.bundle.cjs"]) {
  cpSync(join(convex, file), join(modules, "convex", file), { recursive: true });
}
// pnpm puts what a package depends on beside it.
for (const name of Object.keys(dependencies)) {
  cpSync(realpathSync(join(dirname(convex), name)), join(modules, name), { recursive: true });
}
writeFileSync(
  join(next, "package.json"),
  JSON.stringify({ private: true, type: "module", dependencies: { convex: version } }),
);

if (isLoaded()) {
  execFileSync("launchctl", ["bootout", `${DOMAIN}/${LABEL}`]);
  // It may answer before a backup that was being made has ended.
  while (isLoaded()) {
    await wait(200);
  }
}
rmSync(JOB, { recursive: true, force: true });
renameSync(next, JOB);

const agent = {
  Label: LABEL,
  ProgramArguments: [join(JOB, "node"), join(JOB, "daily.ts")],
  // Every hour, and on waking up when one passed asleep. A Mac that was off loads it at login.
  StartCalendarInterval: { Minute: 17 },
  RunAtLoad: true,
  ProcessType: "Background",
  Umask: 0o077,
  StandardOutPath: LOG,
  StandardErrorPath: LOG,
};
execFileSync("plutil", ["-convert", "xml1", "-o", PLIST, "-"], { input: JSON.stringify(agent) });
execFileSync("launchctl", ["bootstrap", DOMAIN, PLIST], { stdio: "inherit" });
console.log(`${LABEL} 을 등록했다. 오늘 백업이 없으면 지금 받는다. 기록: ${LOG}`);

function isLoaded(): boolean {
  return spawnSync("launchctl", ["print", `${DOMAIN}/${LABEL}`], { stdio: "ignore" }).status === 0;
}
