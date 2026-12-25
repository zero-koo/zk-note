/**
 * Has launchd run `daily.ts` on this Mac (docs/backup.md). It copies there all that the job needs, so the job goes on
 * when this checkout or the Node that ran this is gone. Run it again to bring the job up to date.
 */

import { execFileSync } from "node:child_process";
import { chmodSync, constants, copyFileSync, cpSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const LABEL = "com.zerokoo.zk-note.backup";
const JOB = join(homedir(), "Library/Application Support/zk-note-backup");
const PLIST = join(homedir(), `Library/LaunchAgents/${LABEL}.plist`);
const DOMAIN = `gui/${process.getuid!()}`;

try {
  execFileSync("launchctl", ["bootout", `${DOMAIN}/${LABEL}`], { stdio: "ignore" });
} catch {
  // Not installed yet.
}

mkdirSync(JOB, { recursive: true });
chmodSync(JOB, 0o700);

const node = join(JOB, "node");
rmSync(node, { force: true });
copyFileSync(process.execPath, node, constants.COPYFILE_FICLONE);
for (const file of ["daily.ts", "snapshot.ts"]) copyFileSync(join(import.meta.dirname, file), join(JOB, file));

const modules = join(JOB, "node_modules");
rmSync(modules, { recursive: true, force: true });
const convex = realpathSync(join(import.meta.dirname, "../node_modules/convex"));
const { version, dependencies } = createRequire(import.meta.url)(join(convex, "package.json")) as {
  version: string;
  dependencies: Record<string, string>;
};
for (const file of ["package.json", "bin", "dist/cli.bundle.cjs"])
  cpSync(join(convex, file), join(modules, "convex", file), { recursive: true });
// pnpm puts what a package depends on beside it.
for (const name of Object.keys(dependencies))
  cpSync(realpathSync(join(dirname(convex), name)), join(modules, name), { recursive: true });
writeFileSync(
  join(JOB, "package.json"),
  JSON.stringify({ private: true, type: "module", dependencies: { convex: version } }),
);

const agent = {
  Label: LABEL,
  ProgramArguments: [node, join(JOB, "daily.ts")],
  // Every hour, and on waking up when one passed asleep. A Mac that was off logs in and loads it.
  StartCalendarInterval: { Minute: 17 },
  RunAtLoad: true,
  ProcessType: "Background",
  Umask: 0o077,
  StandardOutPath: join(JOB, "backup.log"),
  StandardErrorPath: join(JOB, "backup.log"),
};
execFileSync("plutil", ["-convert", "xml1", "-o", PLIST, "-"], { input: JSON.stringify(agent) });
execFileSync("launchctl", ["bootstrap", DOMAIN, PLIST], { stdio: "inherit" });
console.log(`${LABEL} 을 등록했다. 오늘 백업이 없으면 지금 받는다. 기록: ${join(JOB, "backup.log")}`);
