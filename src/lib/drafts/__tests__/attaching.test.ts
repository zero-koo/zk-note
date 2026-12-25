/** An 첨부 put in on this device has its file here until the server has it, and is made once (ADR-0026). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../../../convex/_generated/dataModel.js";
import { UnreachedError } from "../../upload-file.ts";
import { baseAt } from "../edits.ts";
import { isLocalId } from "../names.ts";
import { FORGET_MS, type Outbox, openOutbox, RETRY_MS, SEND_DELAY_MS, type SendEdit } from "../outbox.ts";
import { memoryDraftStorage } from "../storage.ts";
import { UNANSWERING } from "./unanswering.ts";

const NOTE = "n1" as Id<"notes">;
const photo = (text = "그림") => new File([text], "사진.png", { type: "image/png" });
const bodyWith = (attachmentId: string | null) =>
  JSON.stringify({ type: "doc", content: [{ type: "attachment", attrs: { attachmentId } }] });

let log: string[];
let bodies: string[];
let uploads: Blob[];
let attachments: Map<string, Id<"attachments">>;
let send: SendEdit;
let storage: ReturnType<typeof memoryDraftStorage>;
const opened: Outbox[] = [];

async function open(): Promise<Outbox> {
  const outbox = await openOutbox(storage, "u1");
  opened.push(outbox);
  return outbox;
}
/** The app closes as it is, and opens again on what is on disk. */
async function restart(outbox: Outbox): Promise<Outbox> {
  await outbox.idle();
  outbox.close();
  return await open();
}
const passes = (ms = SEND_DELAY_MS) => vi.advanceTimersByTimeAsync(ms);
/** What goes on in turns of the event loop that fake timers do not run. */
const settles = async () => {
  for (let i = 0; i < 5; i++) {
    await passes(0);
  }
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
  storage = memoryDraftStorage();
  [log, bodies, uploads, attachments] = [[], [], [], new Map()];
  send = {
    ...UNANSWERING,
    newNote: async () => {
      log.push("newNote");
      return { status: "made", noteId: "note1" as Id<"notes">, without: [] };
    },
    title: async () => {
      log.push("title");
      return { status: "renamed" };
    },
    body: async ({ doc, base }) => {
      log.push("body");
      bodies.push(doc);
      return { status: "saved", version: base.version + 1 };
    },
    upload: async (file) => {
      log.push("upload");
      return `file${uploads.push(file)}` as Id<"_storage">;
    },
    newAttachment: async ({ key }) => {
      log.push("newAttachment");
      if (!attachments.has(key)) {
        attachments.set(key, `att${attachments.size + 1}` as Id<"attachments">);
      }
      return { status: "made", attachmentId: attachments.get(key)! };
    },
  };
});
afterEach(() => {
  for (const outbox of opened.splice(0)) {
    outbox.close();
  }
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("an 첨부 put in offline", () => {
  it("is there with its file after a restart, and goes up after its 노트 and before the body that shows it", async () => {
    const first = await open();
    const noteId = first.makeNote("여행", null);
    const id = await first.makeAttachment(noteId, photo());
    expect(isLocalId(id)).toBe(true);
    first.changeBody(noteId, "여행", bodyWith(id), baseAt(1));

    const outbox = await restart(first);
    expect(outbox.count()).toBe(3);
    expect(outbox.filesSize()).toBe(photo().size);
    expect(await (await outbox.file(id))!.text()).toBe("그림");

    const onUploaded = vi.fn();
    outbox.connect({ ...send, onUploaded });
    await settles();
    await passes();
    expect(log).toEqual(["newNote", "upload", "newAttachment", "body"]);
    expect(uploads[0].type).toBe("image/png");
    expect(bodies).toEqual([bodyWith("att1")]);
    expect(outbox.idOf(id)).toBe("att1");
    expect(outbox.landed().get("att1")).toBe("attachments");
    const [[made, file]] = onUploaded.mock.calls;
    expect([made, await file.text()]).toEqual(["att1", "그림"]);
    await passes(FORGET_MS);
    expect(outbox.hasUnsent()).toBe(false);
    expect(outbox.filesSize()).toBe(0);
    expect(await storage.files.ids("u1")).toEqual([]);
  });

  it("is made once when the app closes before the answer, and not uploaded again", async () => {
    const first = await open();
    first.connect({
      ...send,
      newAttachment: (edit) => {
        void send.newAttachment(edit);
        return new Promise(() => {});
      },
    });
    await first.makeAttachment(NOTE, photo());
    await settles();
    const outbox = await restart(first);
    outbox.connect(send);
    await settles();
    expect(log).toEqual(["upload", "newAttachment", "newAttachment"]);
    expect(attachments.size).toBe(1);
  });

  it("does not hold up the other edits while its file goes up", async () => {
    let finish = (_id: Id<"_storage">) => {};
    const outbox = await open();
    outbox.connect({
      ...send,
      upload: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });
    const id = await outbox.makeAttachment(NOTE, photo());
    outbox.changeBody(NOTE, "회의", bodyWith(id), baseAt(1));
    outbox.changeTitle("n2" as Id<"notes">, "전", "후");
    await passes();
    expect(log).toEqual(["title"]);
    expect(outbox.status(NOTE, [])).toBe("saving");
    finish("file1" as Id<"_storage">);
    await settles();
    expect(log).toEqual(["title", "newAttachment", "body"]);
  });

  it("keeps its file when the server keeps failing, and dropped takes it out of the body", async () => {
    const outbox = await open();
    outbox.connect({ ...send, upload: () => Promise.reject(new Error("500")) });
    const id = await outbox.makeAttachment(NOTE, photo());
    outbox.changeBody(NOTE, "회의", bodyWith(id), baseAt(1));
    for (const wait of RETRY_MS) {
      await passes(wait);
    }
    expect(outbox.issues()).toMatchObject([{ trouble: { kind: "failed" }, edit: { fileName: "사진.png" } }]);
    expect(await outbox.file(id)).toBeDefined();
    expect(bodies).toEqual([]);

    outbox.drop(outbox.issues()[0].key);
    await settles();
    expect(bodies).toEqual([bodyWith(null)]);
    expect(await storage.files.ids("u1")).toEqual([]);
  });

  it("goes up once the connection holds, however often it was lost midway", async () => {
    let isLost = true;
    const outbox = await open();
    outbox.connect({
      ...send,
      upload: (file) => (isLost ? Promise.reject(new UnreachedError()) : send.upload(file)),
    });
    const id = await outbox.makeAttachment(NOTE, photo());
    outbox.changeBody(NOTE, "회의", bodyWith(id), baseAt(1));
    await passes(10 * 60_000);
    expect(outbox.issues()).toEqual([]);
    isLost = false;
    await passes(RETRY_MS.at(-1));
    expect(bodies).toEqual([bodyWith("att1")]);
  });

  it("says so when its file is gone from this device, and holds the body until told", async () => {
    const outbox = await open();
    const id = await outbox.makeAttachment(NOTE, photo());
    outbox.changeBody(NOTE, "회의", bodyWith(id), baseAt(1));
    storage.blobs.clear();
    outbox.connect(send);
    await passes();
    expect(outbox.issues()).toMatchObject([{ trouble: { kind: "fileLost" } }]);
    expect(log).toEqual([]);
  });

  it("goes with a 노트 given up, but not while something else shows it", async () => {
    const outbox = await open();
    outbox.connect({ ...send, newNote: () => Promise.reject(new Error("500")) });
    const noteId = outbox.makeNote("여행", null);
    const only = await outbox.makeAttachment(noteId, photo("하나"));
    const copied = await outbox.makeAttachment(noteId, photo("둘"));
    outbox.changeBody(NOTE, "회의", bodyWith(copied), baseAt(1));
    for (const wait of RETRY_MS) {
      await passes(wait);
    }
    outbox.drop(outbox.issues()[0].key);
    await settles();
    expect(await outbox.file(only)).toBeUndefined();
    expect(log).toEqual(["upload", "newAttachment", "body"]);
    expect(bodies).toEqual([bodyWith("att1")]);
  });

  it("is refused when this device cannot keep its file", async () => {
    storage.files.put = () => Promise.reject(new DOMException("full", "QuotaExceededError"));
    const outbox = await open();
    await expect(outbox.makeAttachment(NOTE, photo())).rejects.toThrow("full");
    expect(outbox.hasUnsent()).toBe(false);
  });

  it("is refused, and its file let go of, when this device cannot keep the edit", async () => {
    storage.put = () => Promise.reject(new DOMException("full", "QuotaExceededError"));
    const outbox = await open();
    await expect(outbox.makeAttachment(NOTE, photo())).rejects.toThrow("could not be kept");
    await settles();
    expect(outbox.hasUnsent()).toBe(false);
    expect(await storage.files.ids("u1")).toEqual([]);
  });

  it("is refused when the edits are discarded while its file is written", async () => {
    const outbox = await open();
    const { put } = storage.files;
    storage.files.put = async (...args) => {
      outbox.stop();
      await put(...args);
    };
    await expect(outbox.makeAttachment(NOTE, photo())).rejects.toThrow("discarded");
    expect(await storage.files.ids("u1")).toEqual([]);
  });
});

describe("on disk", () => {
  it("what shows a new 첨부 is left alone by an app that does not know of those", async () => {
    const outbox = await open();
    const id = await outbox.makeAttachment(NOTE, photo());
    outbox.changeBody(NOTE, "회의", bodyWith(id), baseAt(1));
    outbox.changeDetail(
      "t1" as Id<"tasks">,
      { title: "일", status: "todo", isInTrash: false },
      JSON.stringify([{ type: "attachment", attrs: { attachmentId: id } }]),
      baseAt(1),
    );
    outbox.changeBody("n2" as Id<"notes">, "다른 노트", bodyWith("att9"), baseAt(1));
    await outbox.idle();
    const kinds = (await storage.list("u1")).map(([, value]) => JSON.parse(value).kind);
    expect(kinds).toEqual(["attachmentEdit", "attachmentEdit", "attachmentEdit", "edit"]);
  });

  it("a file no edit is of is deleted when the app opens, one of another tab's edit is not", async () => {
    const other = await open();
    await other.makeAttachment(NOTE, photo());
    const [kept] = await storage.files.ids("u1");
    await storage.files.put("u1", "local-left", photo());
    await open();
    await settles();
    expect(await storage.files.ids("u1")).toEqual([kept]);
  });
});
