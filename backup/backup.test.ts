import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { backUp, outdated } from "./daily.ts";
import { readSnapshot } from "./snapshot.ts";

const days = (from: string, count: number) =>
  Array.from({ length: count }, (_, i) => new Date(Date.parse(from) + i * 86_400_000).toISOString().slice(0, 10));

describe("the days to let go of", () => {
  it("are none until there are more than 14", () => {
    expect(outdated(days("2026-12-05", 14))).toEqual([]);
  });

  it("are those before the last 14, but for the first of each month", () => {
    const kept = days("2026-10-20", 60).filter((day) => !outdated(days("2026-10-20", 60)).includes(day));
    expect(kept).toEqual(["2026-10-20", "2026-11-01", "2026-12-01", ...days("2026-12-05", 14)]);
  });

  it("are the same whether the job ran every day or not at all for a month", () => {
    const kept = new Set<string>();
    for (const day of days("2026-10-20", 60)) {
      kept.add(day);
      for (const old of outdated([...kept])) {
        kept.delete(old);
      }
    }
    expect(outdated([...kept])).toEqual([]);
    expect([...kept].slice(0, 3)).toEqual(["2026-10-20", "2026-11-01", "2026-12-01"]);
    expect(outdated([...days("2026-11-01", 14), "2027-01-20"])).toEqual([]);
  });
});

describe("with a deployment", () => {
  const FILE = "bytes of a file";
  const sha256 = createHash("sha256").update(FILE).digest("base64");
  const TABLES = {
    users: "{}\n",
    notes: "{}\n{}\n",
    noteBodies: "{}\n{}\n",
    projects: "{}\n",
    tasks: "{}\n{}\n{}\n",
    folders: "",
    attachments: `${JSON.stringify({ storageId: "f1" })}\n`,
    _storage: `${JSON.stringify({ _id: "f1", sha256 })}\n`,
  };

  let dir: string;
  let folder: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "zk-note-backup-"));
    folder = join(dir, "daily");
  });
  afterEach(() => rmSync(dir, { recursive: true }));

  /** Writes the ZIP file `npx convex export` would. */
  const exportOf =
    (tables: Record<string, string | undefined>, files: Record<string, string> = { "f1.txt": FILE }) =>
    async (zip: string) => {
      const from = mkdtempSync(join(dir, "export-"));
      for (const [table, lines] of Object.entries(tables)) {
        if (lines === undefined) {
          continue;
        }
        mkdirSync(join(from, table));
        writeFileSync(join(from, table, "documents.jsonl"), lines);
      }
      for (const [name, bytes] of Object.entries(files)) {
        writeFileSync(join(from, "_storage", name), bytes);
      }
      execFileSync("zip", ["-qr", zip, "."], { cwd: from });
    };
  const refuse = async () => {
    throw new Error("offline");
  };
  const on = (today: string, exportTo = exportOf(TABLES)) => backUp({ folder, today, exportTo, retryAfterMs: [0, 0] });

  it("counts the rows of every table", async () => {
    const zip = join(dir, "a.zip");
    await exportOf(TABLES)(zip);
    expect(Object.fromEntries(await readSnapshot(zip))).toEqual({
      ...{ users: 1, notes: 2, noteBodies: 2, projects: 1, tasks: 3, folders: 0, attachments: 1, _storage: 1 },
    });
  });

  it("counts a row once whatever its text, and reads it", async () => {
    const zip = join(dir, "a.zip");
    const row = `${JSON.stringify({ storageId: "f1", fileName: "a\u2028b\u2029c\r.png" })}\n`;
    await exportOf({ ...TABLES, notes: row, attachments: row })(zip);
    const rows = await readSnapshot(zip);
    expect([rows.get("notes"), rows.get("attachments")]).toEqual([1, 1]);
  });

  it("makes one backup a day, in a folder only the owner can open", async () => {
    mkdirSync(folder, { mode: 0o755 });
    await on("2026-12-24");
    await on("2026-12-25");
    expect(await on("2026-12-25", refuse)).toBeUndefined();
    expect(readdirSync(folder)).toEqual(["prod-2026-12-24.zip", "prod-2026-12-25.zip"]);
    expect(statSync(folder).mode.toString(8).slice(-3)).toBe("700");
  });

  it("tries again when the first tries fail", async () => {
    let tries = 0;
    await on("2026-12-25", async (zip) => {
      tries += 1;
      return tries < 3 ? refuse() : exportOf(TABLES)(zip);
    });
    expect(readdirSync(folder)).toEqual(["prod-2026-12-25.zip"]);
  });

  it.each([
    ["the export fails", refuse, "offline"],
    ["a table that has rows comes empty", exportOf({ ...TABLES, tasks: "" }), "tasks"],
    ["a table is not there", exportOf({ ...TABLES, notes: undefined }), "notes"],
    ["the stored files are left out", exportOf({ ...TABLES, _storage: "" }, {}), "첨부 1개"],
    ["a stored file is missing", exportOf(TABLES, {}), "백업에 없다"],
    ["a stored file has other bytes", exportOf(TABLES, { "f1.txt": "other" }), "다르다"],
    ["the file is not whole", async (zip: string) => writeFileSync(zip, "PK"), "깨졌다"],
  ])("keeps what there was when %s", async (_, exportTo, why) => {
    mkdirSync(folder);
    for (const day of days("2026-12-01", 20)) {
      writeFileSync(join(folder, `prod-${day}.zip`), "");
    }
    const before = readdirSync(folder);
    await expect(on("2026-12-25", exportTo)).rejects.toThrow(why);
    expect(readdirSync(folder)).toEqual(before);
  });

  it("notices bytes that changed on the disk", async () => {
    const zip = join(dir, "a.zip");
    await exportOf({ ...TABLES, tasks: `${"x".repeat(50)}\n` })(zip);
    const bytes = readFileSync(zip);
    const at = bytes.indexOf("tasks/documents.jsonl") + "tasks/documents.jsonl".length + 30;
    bytes[at] = 0xff - bytes[at];
    writeFileSync(zip, bytes);
    await expect(readSnapshot(zip)).rejects.toThrow("깨졌다");
  });

  it("says nothing of what is in a row it cannot read", async () => {
    const zip = join(dir, "a.zip");
    await exportOf({ ...TABLES, attachments: "secret\n" })(zip);
    await expect(readSnapshot(zip)).rejects.toThrow(/^attachments 표에 읽을 수 없는 줄이 있다$/u);
  });

  it("deletes only the backups it made", async () => {
    await on("2026-10-01");
    writeFileSync(join(folder, "prod-before-something-20261002.zip"), "");
    writeFileSync(join(folder, "prod-2026-10-02 copy.zip"), "");
    for (const day of days("2026-10-02", 20)) {
      await on(day);
    }
    const left = readdirSync(folder);
    expect(left).toContain("prod-before-something-20261002.zip");
    expect(left).toContain("prod-2026-10-02 copy.zip");
    expect(left).toContain("prod-2026-10-01.zip");
    expect(left).not.toContain("prod-2026-10-02.zip");
    expect(left).toHaveLength(2 + 1 + 14);
  });
});
