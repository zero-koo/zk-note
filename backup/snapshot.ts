import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import type { Readable } from "node:stream";
import { text } from "node:stream/consumers";
import type { Doc, TableNames } from "../convex/_generated/dataModel.js";

/** How many rows each table of a Convex snapshot has. `_storage` is the stored files. */
export type RowCounts = Map<string, number>;

/** What the app cannot have none of while anyone uses it. */
const NEVER_EMPTY: TableNames[] = ["users", "notes", "noteBodies", "projects", "tasks"];

const TABLE_ROWS = /^(?<table>\w+)\/documents\.jsonl$/u;

/**
 * Reads the whole of the ZIP file `npx convex export` made, and throws unless it could bring everything back. The
 * errors name tables and never say what is in them.
 */
export async function readSnapshot(zip: string): Promise<RowCounts> {
  const entries = await unzip(["-Z1", zip], async (out) => (await text(out)).split("\n"));
  const rows: RowCounts = new Map();
  const stored = new Map<string, string>();
  const attached: string[] = [];
  const attachments: TableNames = "attachments";

  for (const entry of entries) {
    const table = TABLE_ROWS.exec(entry)?.[1];
    if (table === undefined || table === "_tables") {
      continue;
    }
    let count = 0;
    await unzip(["-p", zip, entry], async (out) => {
      for await (const line of linesOf(out)) {
        count += 1;
        if (table === "_storage") {
          const { _id, sha256 } = parse<{ _id: string; sha256: string }>(line, table);
          stored.set(_id, sha256);
        }
        if (table === attachments) {
          attached.push(parse<Doc<"attachments">>(line, table).storageId);
        }
      }
    });
    rows.set(table, count);
  }

  const empty = NEVER_EMPTY.filter((table) => !rows.get(table));
  if (empty.length > 0) {
    throw new Error(`비어 있는 표가 있다: ${empty.join(", ")}`);
  }

  const lost = attached.filter((id) => !stored.has(id)).length;
  if (lost > 0) {
    throw new Error(`첨부 ${lost}개의 파일이 백업에 없다`);
  }

  const files = new Map(
    entries.filter((entry) => entry.startsWith("_storage/")).map((entry) => [entry.slice(9).split(".")[0], entry]),
  );
  for (const [id, sha256] of stored) {
    const entry = files.get(id);
    if (entry === undefined) {
      throw new Error("저장된 파일 하나가 백업에 없다");
    }
    const hash = createHash("sha256");
    await unzip(["-p", zip, entry], async (out) => {
      for await (const chunk of out) {
        hash.update(chunk);
      }
    });
    if (hash.digest("base64") !== sha256) {
      throw new Error("저장된 파일 하나의 내용이 서버의 것과 다르다");
    }
  }
  return rows;
}

/** `node:readline` ends a line at U+2028 and U+2029 too, which JSON may have inside a string. */
async function* linesOf(out: Readable): AsyncGenerator<string> {
  let rest = "";
  for await (const chunk of out.setEncoding("utf8")) {
    const lines = (rest + chunk).split("\n");
    [rest] = lines.splice(-1);
    yield* lines;
  }
  if (rest !== "") {
    yield rest;
  }
}

/** `JSON.parse` quotes what it could not read. */
function parse<T>(line: string, table: string): T {
  try {
    return JSON.parse(line) as T;
  } catch {
    // biome-ignore lint/style/useErrorCause: the cause would quote the row in backup.log.
    throw new Error(`${table} 표에 읽을 수 없는 줄이 있다`);
  }
}

/** unzip checks the CRC of what it reads, and says so only when it ends. */
async function unzip<T>(args: string[], read: (out: Readable) => Promise<T>): Promise<T> {
  const child = spawn("unzip", args, { stdio: ["ignore", "pipe", "ignore"] });
  const ended = new Promise<number | null>((resolve, reject) => child.once("error", reject).once("close", resolve));
  const [result, code] = await Promise.all([read(child.stdout), ended]);
  if (code !== 0) {
    throw new Error(`ZIP 파일이 깨졌다 (unzip ${code})`);
  }
  return result;
}
