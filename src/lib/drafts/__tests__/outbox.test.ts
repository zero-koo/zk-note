/**
 * No edit of a 노트 is lost, sent twice or put over what it never saw, with a
 * stand-in for the server that keeps its rules (convex/notes.ts `applyBody`,
 * `applyTitle`) and can be made to lose its answers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../../../convex/_generated/dataModel.js";
import type { BodyResult, TitleResult } from "../../../../convex/appliedEdits.ts";
import { BODY_MAX_BYTES } from "../../../../convex/noteDoc.ts";
import { baseAt } from "../edits.ts";
import { FORGET_MS, type Outbox, openOutbox, RETRY_MS, SEND_DELAY_MS, type SendEdit } from "../outbox.ts";
import { memoryDraftStorage } from "../storage.ts";
import { UNANSWERING } from "./unanswering.ts";

const NOTE = "n1" as Id<"notes">;

function fakeServer() {
  const applied = new Map<string, BodyResult | TitleResult>();
  const server = {
    note: { title: "회의", doc: "처음", version: 3 } as { title: string; doc: string; version: number } | null,
    /** By the run each came from. */
    copies: new Map<string, string>(),
    /** How many edits were applied, not sent. */
    writes: 0,
    save: (doc: string) => Object.assign(server.note!, { doc, version: server.note!.version + 1 }),
    body: ({ key, base, doc }: Parameters<SendEdit["body"]>[0]): BodyResult =>
      once(key, () => {
        if (server.note && server.note.version === base.version) {
          return { status: "saved", version: server.save(doc).version };
        }
        server.copies.set(base.saveKey, doc);
        return { status: "copied", copyId: `copy-${base.saveKey}` as never, isNoteGone: server.note === null };
      }),
    title: ({ key, from, to }: Parameters<SendEdit["title"]>[0]): TitleResult =>
      once(key, () => {
        if (server.note?.title !== from) {
          return { status: "kept", title: server.note?.title ?? null };
        }
        server.note.title = to;
        return { status: "renamed" };
      }),
  };
  const once = <R extends BodyResult | TitleResult>(key: string, apply: () => R): R => {
    if (!applied.has(key)) {
      applied.set(key, apply());
      server.writes += 1;
    }
    return applied.get(key) as R;
  };
  return server;
}

let server: ReturnType<typeof fakeServer>;
let storage: ReturnType<typeof memoryDraftStorage>;
const onCopied = vi.fn();
const opened: Outbox[] = [];

async function open(from = storage): Promise<Outbox> {
  const outbox = await openOutbox(from, "u1");
  opened.push(outbox);
  return outbox;
}
const answering = (): SendEdit => ({
  ...UNANSWERING,
  body: async (edit) => server.body(edit),
  title: async (edit) => server.title(edit),
  onCopied,
});
/** The server gets the edits, and its answers never come. */
const answersLost = (): SendEdit => ({
  ...UNANSWERING,
  body: (edit) => {
    server.body(edit);
    return new Promise(() => {});
  },
  title: (edit) => {
    server.title(edit);
    return new Promise(() => {});
  },
  onCopied,
});
const unreachable = (): SendEdit => ({ ...UNANSWERING, onCopied });
const passes = (ms = SEND_DELAY_MS) => vi.advanceTimersByTimeAsync(ms);
/** The app closes as it is, and opens again on what is on disk. */
async function restart(outbox: Outbox): Promise<Outbox> {
  await outbox.idle();
  outbox.close();
  return await open();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
  server = fakeServer();
  storage = memoryDraftStorage();
  onCopied.mockReset();
});
afterEach(() => {
  for (const outbox of opened.splice(0)) {
    outbox.close();
  }
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a 노트 edited offline", () => {
  it("is there after a restart, and is sent once when connected", async () => {
    const first = await open();
    first.changeBody(NOTE, "회의", "하나", baseAt(3));
    first.changeTitle(NOTE, "회의", "주간 회의");

    const again = await restart(first);
    expect(again.body(NOTE)?.doc).toBe("하나");
    expect(again.unsent().titles.get(NOTE)).toBe("주간 회의");
    expect(again.count()).toBe(2);

    again.connect(answering());
    await passes();
    expect(server.note).toEqual({ title: "주간 회의", doc: "하나", version: 4 });
    expect(server.writes).toBe(2);
    expect(again.hasUnsent()).toBe(false);
    await passes(FORGET_MS);
    expect(storage.rows.size).toBe(0);
  });

  it("is sent once though the app closed before the answer came", async () => {
    const first = await open();
    first.connect(answersLost());
    first.changeBody(NOTE, "회의", "하나", baseAt(3));
    first.changeTitle(NOTE, "회의", "주간 회의");
    first.flush();
    await passes(0);
    const again = await restart(first);
    // Meanwhile another device goes on from it.
    server.save("하나, 다른 기기");

    again.connect(answering());
    await passes();
    expect(server.note?.doc).toBe("하나, 다른 기기");
    expect(server.copies.size).toBe(0);
    expect(again.hasUnsent()).toBe(false);
  });

  it("goes on without a 충돌 사본 when more was written after an answer was lost", async () => {
    const first = await open();
    const base = baseAt(3);
    first.connect(answersLost());
    first.changeBody(NOTE, "회의", "하나", base);
    await passes();
    first.changeBody(NOTE, "회의", "하나 둘", base);

    const again = await restart(first);
    // Written after the restart, on what was found.
    again.changeBody(NOTE, "회의", "하나 둘 셋", again.body(NOTE)!.base);
    again.connect(answering());
    await passes();
    expect(server.note).toMatchObject({ doc: "하나 둘 셋", version: 6 });
    expect(server.copies.size).toBe(0);
  });

  it("never has an edit changed that the server may have", async () => {
    const outbox = await open();
    const base = baseAt(3);
    const sent: string[] = [];
    let answer = (_: BodyResult) => {};
    outbox.connect({
      ...unreachable(),
      body: ({ key, doc }) => {
        sent.push(`${key} ${doc}`);
        return new Promise((resolve) => {
          answer = resolve;
        });
      },
    });
    outbox.changeBody(NOTE, "회의", "하나", base);
    await passes();
    outbox.changeBody(NOTE, "회의", "둘", base);
    outbox.changeBody(NOTE, "회의", "셋", base);
    await passes();
    answer({ status: "saved", version: 4 });
    await passes();
    expect(sent.map((edit) => edit.split(" ")[1])).toEqual(["하나", "셋"]);
    expect(new Set(sent.map((edit) => edit.split(" ")[0])).size).toBe(2);
  });

  it("and elsewhere too goes into one 충돌 사본, with what was typed on", async () => {
    const outbox = await open();
    const base = baseAt(3);
    outbox.changeBody(NOTE, "회의", "하나", base);
    server.save("다른 기기");
    const again = await restart(outbox);
    again.changeBody(NOTE, "회의", "하나 둘", again.body(NOTE)!.base);
    again.connect(answering());
    await passes();
    expect(server.note?.doc).toBe("다른 기기");
    expect([...server.copies.values()]).toEqual(["하나 둘"]);
    expect(onCopied).toHaveBeenCalledWith(`copy-${base.saveKey}`, "savedElsewhere");
  });

  it("and deleted elsewhere goes into a copy, and says so", async () => {
    const outbox = await open();
    outbox.changeBody(NOTE, "회의", "하나", baseAt(3));
    outbox.changeTitle(NOTE, "회의", "주간 회의");
    server.note = null;
    outbox.connect(answering());
    await passes();
    expect([...server.copies.values()]).toEqual(["하나"]);
    expect(onCopied).toHaveBeenCalledWith(expect.any(String), "noteGone");
    expect(outbox.issues()).toMatchObject([{ trouble: { kind: "noteGone" } }]);
  });
});

describe("a title changed on two devices", () => {
  const clash = async () => {
    const outbox = await open();
    outbox.changeTitle(NOTE, "회의", "내 제목");
    server.note!.title = "먼저 저장된 제목";
    outbox.connect(answering());
    await passes();
    return outbox;
  };

  it("keeps the first, and asks about the other until it is answered", async () => {
    const outbox = await clash();
    expect(server.note?.title).toBe("먼저 저장된 제목");
    expect(outbox.unsent().titles.size).toBe(0);
    const again = await restart(outbox);
    expect(again.issues()).toMatchObject([
      { edit: { to: "내 제목" }, trouble: { kind: "titleKept", title: "먼저 저장된 제목" } },
    ]);
    expect(again.hasUnsent()).toBe(true);
  });

  it("takes the other when the 사용자 says so, unless it changed again", async () => {
    const outbox = await clash();
    server.note!.title = "또 바뀐 제목";
    outbox.insist(outbox.issues()[0].key);
    await passes();
    expect(server.note?.title).toBe("또 바뀐 제목");
    outbox.insist(outbox.issues()[0].key);
    await passes();
    expect(server.note?.title).toBe("내 제목");
    expect(outbox.hasUnsent()).toBe(false);
  });

  it("asks about what is typed on, rather than take it for the answer", async () => {
    const outbox = await clash();
    outbox.changeTitle(NOTE, "회의", "내 제목!");
    expect(outbox.issues()).toMatchObject([{ edit: { to: "내 제목!" } }]);
    await passes();
    expect(server.note?.title).toBe("먼저 저장된 제목");
    expect(outbox.issues()).toMatchObject([{ edit: { to: "내 제목!" } }]);
    outbox.insist((await restart(outbox)).issues()[0].key);
    const again = opened.at(-1)!;
    again.connect(answering());
    again.insist(again.issues()[0].key);
    await passes();
    expect(server.note?.title).toBe("내 제목!");
  });

  it("forgets the other when the 사용자 leaves it", async () => {
    const outbox = await clash();
    outbox.drop(outbox.issues()[0].key);
    expect(server.note?.title).toBe("먼저 저장된 제목");
    expect((await restart(outbox)).hasUnsent()).toBe(false);
  });

  it("asks once, about what was typed last", async () => {
    const outbox = await open();
    let answer = () => {};
    server.note!.title = "먼저 저장된 제목";
    outbox.connect({
      ...answering(),
      title: (edit) =>
        new Promise((resolve) => {
          answer = () => resolve(server.title(edit));
        }),
    });
    outbox.changeTitle(NOTE, "회의", "내");
    await passes();
    outbox.changeTitle(NOTE, "회의", "내 제목");
    answer();
    await passes();
    expect(outbox.issues()).toEqual([]);
    answer();
    await passes();
    expect(outbox.issues()).toMatchObject([{ edit: { to: "내 제목" } }]);
  });

  it("is no edit once typed back", async () => {
    const outbox = await open();
    outbox.changeTitle(NOTE, "회의", "회의록");
    outbox.changeTitle(NOTE, "회의", "회의");
    expect(outbox.hasUnsent()).toBe(false);
  });
});

describe("an edit the server does not take", () => {
  it("that is too large stays, and goes once it is cut down", async () => {
    const outbox = await open();
    const base = baseAt(3);
    outbox.connect(answering());
    outbox.changeBody(NOTE, "회의", "가".repeat(BODY_MAX_BYTES), base);
    await passes();
    expect(server.writes).toBe(0);
    expect(outbox.issues()).toMatchObject([{ trouble: { kind: "tooLarge" } }]);

    const again = await restart(outbox);
    again.connect(answering());
    await passes();
    expect(again.issues()).toHaveLength(1);
    again.changeBody(NOTE, "회의", "줄인 글", again.body(NOTE)!.base);
    await passes();
    expect(server.note?.doc).toBe("줄인 글");
    expect(again.hasUnsent()).toBe(false);
  });

  it("is retried, then left for the 사용자, and does not hold up the others", async () => {
    const outbox = await open();
    const body = vi.fn<SendEdit["body"]>().mockRejectedValue(new Error("bug"));
    outbox.connect({ ...answering(), body });
    outbox.changeBody(NOTE, "회의", "하나", baseAt(3));
    outbox.changeTitle(NOTE, "회의", "주간 회의");
    await passes();
    expect(server.note?.title).toBe("주간 회의");
    expect(outbox.status(NOTE, [])).toBe("error");
    expect(outbox.issues()).toEqual([]);
    for (const wait of RETRY_MS) {
      await passes(wait);
    }
    expect(body).toHaveBeenCalledTimes(1 + RETRY_MS.length);
    expect(outbox.issues()).toMatchObject([{ trouble: { kind: "failed" }, edit: { doc: "하나" } }]);

    const again = await restart(outbox);
    again.connect(answering());
    await passes();
    expect(server.note?.doc).toBe("하나");
  });

  it("gives way to what was typed since", async () => {
    const outbox = await open();
    const base = baseAt(3);
    let fail = () => {};
    outbox.connect({
      ...answering(),
      body: () =>
        new Promise((_, reject) => {
          fail = () => reject(new Error("bug"));
        }),
    });
    outbox.changeBody(NOTE, "회의", "하나", base);
    await passes();
    outbox.changeBody(NOTE, "회의", "하나 둘", base);
    fail();
    await passes();
    outbox.connect(answering());
    fail();
    await passes(RETRY_MS[0] + RETRY_MS[1]);
    expect(server.note).toMatchObject({ doc: "하나 둘", version: 4 });
  });
});

describe("an edit found on opening that the server may have", () => {
  /** What was sent before the app closed landed, and sending it again fails `times` times first. */
  async function found(edit: (outbox: Outbox) => void, times: number) {
    const first = await open();
    first.connect(answersLost());
    edit(first);
    first.flush();
    await passes(0);
    const again = await restart(first);
    let left = times;
    const flaky = <T>(answer: () => Promise<T>) => {
      if (left > 0) {
        left -= 1;
        return Promise.reject(new Error("busy"));
      }
      return answer();
    };
    const { body, title } = answering();
    again.connect({ ...UNANSWERING, body: (e) => flaky(() => body(e)), title: (e) => flaky(() => title(e)), onCopied });
    await passes(0);
    return again;
  }

  it("is not changed by what is typed after sending it failed", async () => {
    const outbox = await found((o) => {
      o.changeBody(NOTE, "회의", "하나", baseAt(3));
      o.changeTitle(NOTE, "회의", "내");
    }, 4);
    outbox.changeBody(NOTE, "회의", "하나 둘", outbox.body(NOTE)!.base);
    outbox.changeTitle(NOTE, "회의", "내 제목");
    await passes(RETRY_MS[0] + RETRY_MS[1]);
    expect(server.note).toMatchObject({ doc: "하나 둘", title: "내 제목" });
    expect(server.copies.size).toBe(0);
    expect(outbox.hasUnsent()).toBe(false);
  });

  it("is given up at last for what was typed since, which is not lost", async () => {
    const outbox = await found((o) => o.changeBody(NOTE, "회의", "하나", baseAt(3)), 1 + RETRY_MS.length);
    for (const wait of RETRY_MS) {
      await passes(wait);
    }
    expect(outbox.issues()).toHaveLength(1);
    outbox.changeBody(NOTE, "회의", "하나 둘", outbox.body(NOTE)!.base);
    await passes();
    expect([server.note?.doc, ...server.copies.values()]).toContain("하나 둘");
    expect(outbox.hasUnsent()).toBe(false);
  });
});

it("keeps the last copy on a full disk, though a newer one took its place", async () => {
  const outbox = await open();
  const base = baseAt(3);
  outbox.connect({ ...answering(), body: () => Promise.reject(new Error("busy")) });
  outbox.changeBody(NOTE, "회의", "하나", base);
  await outbox.idle();
  const { put } = storage;
  storage.put = () => Promise.reject(new Error("full"));
  await passes();
  outbox.changeBody(NOTE, "회의", "하나 둘", base);
  await passes(RETRY_MS[0] + FORGET_MS);
  expect([...storage.rows.values()].join()).toContain("하나");
  storage.put = put;
  outbox.connect(answering());
  await passes(RETRY_MS[1] + RETRY_MS[2]);
  expect(server.note?.doc).toBe("하나 둘");
  await passes(2 * FORGET_MS);
  expect(storage.rows.size).toBe(0);
});

it("is still sent when this device cannot keep it, and says so until then", async () => {
  const outbox = await open();
  const { put } = storage;
  storage.put = () => Promise.reject(new DOMException("full", "QuotaExceededError"));
  outbox.changeBody(NOTE, "회의", "하나", baseAt(3));
  await passes(0);
  expect(outbox.hasFailedToKeep()).toBe(true);
  expect(outbox.isAtRisk()).toBe(true);
  storage.put = put;
  outbox.connect(answering());
  await passes();
  expect(server.note?.doc).toBe("하나");
  await passes(FORGET_MS);
  expect(outbox.hasFailedToKeep()).toBe(false);
});

it("belongs to one 사용자", async () => {
  const mine = await open();
  mine.changeBody(NOTE, "회의", "내 글", baseAt(3));
  await mine.idle();
  mine.close();
  const theirs = await openOutbox(storage, "u2");
  opened.push(theirs);
  expect(theirs.hasUnsent()).toBe(false);
});

describe("two tabs", () => {
  it("send each its own, and the one left takes over the other's as it closes", async () => {
    const first = await open();
    first.changeBody(NOTE, "회의", "하나", baseAt(3));
    await first.idle();
    const second = await open();
    second.connect(answering());
    await passes();
    expect(second.hasUnsent()).toBe(false);
    expect(server.writes).toBe(0);

    first.close();
    await passes();
    expect(server.note?.doc).toBe("하나");
    expect(second.hasUnsent()).toBe(false);
  });

  it.each(["before", "after"])("pass on what was written in one opened %s the one left", async (order) => {
    const [one, two] = [await open(), await open()];
    const [closing, left] = order === "before" ? [one, two] : [two, one];
    left.connect(answering());
    await passes();
    closing.changeBody(NOTE, "회의", "하나", baseAt(3));
    await closing.idle();
    closing.close();
    await passes();
    expect(server.note?.doc).toBe("하나");
  });

  it("put neither's writing over the other's", async () => {
    const first = await open();
    const second = await open();
    first.changeBody(NOTE, "회의", "첫 탭", baseAt(3));
    second.changeBody(NOTE, "회의", "둘째 탭", baseAt(3));
    first.close();
    const last = await restart(second);
    last.connect(answering());
    await passes();
    expect([server.note?.doc, ...server.copies.values()]).toEqual(["첫 탭", "둘째 탭"]);
  });
});

describe("a draft kept by an app from before the outbox (ADR-0015)", () => {
  const OLD = { kind: "note", noteId: NOTE, baseVersion: 3, saveKey: "k1", doc: "옛 앱의 글", title: "옛 앱의 제목" };
  beforeEach(() => storage.put("u1", "note-k1", JSON.stringify(OLD)));

  it("is moved here and sent on its version, asking about the title it changed", async () => {
    const outbox = await open();
    await passes(0);
    expect([...storage.rows.keys()].some((id) => id.includes("note-k1"))).toBe(false);
    expect(outbox.body(NOTE)).toMatchObject({ doc: "옛 앱의 글", base: { version: 3, saveKey: "k1" } });
    outbox.connect(answering());
    await passes();
    expect(server.note).toMatchObject({ doc: "옛 앱의 글", title: "회의" });
    expect(outbox.issues()).toMatchObject([{ edit: { to: "옛 앱의 제목" } }]);
  });

  it.each([0, 1, 2])("survives the app closing after %i of the writes that move it", async (writes) => {
    const { put, remove } = storage;
    let left = writes;
    const mayPass = () => {
      const isLeft = left > 0;
      left -= 1;
      return isLeft;
    };
    storage.put = (...args) => (mayPass() ? put(...args) : new Promise(() => {}));
    storage.remove = (...args) => (mayPass() ? remove(...args) : new Promise(() => {}));
    (await open()).close();
    await passes(0);
    Object.assign(storage, { put, remove });

    const again = await open();
    expect(again.count()).toBe(2);
    again.connect(answering());
    await passes();
    expect(server.note?.doc).toBe("옛 앱의 글");
    expect(server.writes).toBe(2);
    expect(server.copies.size).toBe(0);
    again.drop(again.issues()[0].key);
    await passes(FORGET_MS);
    expect(storage.rows.size).toBe(0);
  });

  it("that an old tab wrote on in after it was moved is another edit", async () => {
    const outbox = await open();
    outbox.connect(answering());
    await passes(FORGET_MS + SEND_DELAY_MS);
    await storage.put("u1", "note-k1", JSON.stringify({ ...OLD, doc: "옛 앱의 글, 더" }));
    const again = await restart(outbox);
    again.connect(answering());
    await passes();
    expect([server.note?.doc, ...server.copies.values()]).toContain("옛 앱의 글, 더");
  });

  it("stays where it was on a full disk, and is sent all the same", async () => {
    storage.put = () => Promise.reject(new Error("full"));
    const outbox = await open();
    await passes(0);
    expect([...storage.rows.values()]).toEqual([JSON.stringify(OLD)]);
    outbox.connect(answering());
    await passes();
    expect(server.note?.doc).toBe("옛 앱의 글");
  });
});

it("leaves what it cannot read where it is", async () => {
  await storage.put("u1", "edit-x", JSON.stringify({ kind: "edit", key: "x", seq: 1, list: "l", edit: { kind: "new" } }));
  await storage.put("u1", "note-y", "not json");
  const outbox = await open();
  await outbox.idle();
  expect(outbox.hasUnsent()).toBe(false);
  expect(storage.rows.size).toBe(2);
});
