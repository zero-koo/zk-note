import { useConvex } from "convex/react";
import { useEffect, useRef, useState } from "react";
import { useConnection } from "~/lib/connection.tsx";
import { NotMadeError, withIds } from "~/lib/drafts/names.ts";
import type { ExportSource, NoteToExport } from "~/lib/editor/export-note.ts";
import { noop } from "~/lib/noop.ts";
import { usePlatform } from "~/lib/platform/index.tsx";
import { PressExpiredError } from "~/lib/platform/types.ts";
import { useKept } from "~/lib/query-cache.tsx";
import { useDrafts } from "../drafts/drafts-context.ts";

/** The server is not waited for longer: a file that late would come as a surprise. */
export const EXPORT_WAIT_MS = 10_000;

export type NoteExportState =
  | { kind: "idle" }
  | { kind: "exporting" }
  | { kind: "failed" }
  /** The server is out of reach, and this device does not have all of the 노트. */
  | { kind: "unreachable" }
  /** The file is made, but the browser wants another press to save it. */
  | { kind: "ready"; save: () => void };

class UnreachableError extends Error {}

export interface NoteExport {
  state: NoteExportState;
  /** `read` gives the 노트, from `source` unless the caller has it. Never rejects: `state` says how it went. */
  run: (read: (source: ExportSource) => NoteToExport | Promise<NoteToExport>) => Promise<void>;
}

/**
 * Exports from the server, or from what this device kept once the server is out
 * of reach or has yet to make something in the 노트. Show `state` with `<NoteExportNotice>`, and disable the button while
 * it is `exporting`.
 */
export function useNoteExport(): NoteExport {
  const convex = useConvex();
  const platform = usePlatform();
  const { outbox } = useDrafts();
  const { isOffline } = useConnection();
  const kept = useKept();
  const latest = useRef({ isOffline, kept });
  latest.current = { isOffline, kept };
  const [state, setState] = useState<NoteExportState>({ kind: "idle" });
  /** Ends the wait for the server, if there is one. */
  const giveUp = useRef(noop);

  useEffect(() => {
    if (isOffline) {
      giveUp.current();
    }
  }, [isOffline]);

  const save = async (fileName: string, file: Blob): Promise<void> => {
    try {
      await platform.saveFile(fileName, file);
      setState({ kind: "idle" });
    } catch (error) {
      if (!(error instanceof PressExpiredError)) {
        throw error;
      }
      setState({ kind: "ready", save: () => void attempt(() => save(fileName, file)) });
    }
  };

  const attempt = async (work: () => Promise<void>): Promise<void> => {
    setState({ kind: "exporting" });
    try {
      await work();
    } catch (error) {
      const isUnreachable = error instanceof UnreachableError;
      if (!isUnreachable) {
        console.error("노트를 내보내지 못했습니다:", error);
      }
      setState({ kind: isUnreachable ? "unreachable" : "failed" });
    }
  };

  const run: NoteExport["run"] = (read) =>
    attempt(async () => {
      const make = async (from: "server" | "device") => {
        // Loaded when first used: the sidebar is on every screen, the markdown writer is not.
        const { deviceSource, exportNote, serverSource } = await import("~/lib/editor/export-note.ts");
        const source = from === "server" ? serverSource(convex) : deviceSource(latest.current.kept, outbox);
        const { title, doc } = await read(source);
        return exportNote(source, { title, doc: JSON.parse(withIds(JSON.stringify(doc), outbox.idOf)) });
      };
      const makeOffline = () =>
        inTime(make("device")).catch((error: unknown) => {
          console.warn("이 기기에 있는 것으로 내보내지 못했습니다:", error);
          throw new UnreachableError();
        });
      const { fileName, markdown } = latest.current.isOffline
        ? await makeOffline()
        : await inTime(make("server"), giveUp).catch((error: unknown) => {
            if (error instanceof UnreachableError || error instanceof NotMadeError) {
              return makeOffline();
            }
            throw error;
          });
      await save(fileName, new Blob([markdown], { type: "text/markdown;charset=utf-8" }));
    });

  return { state, run };
}

/** `work`, or an `UnreachableError` once it takes too long or `giveUp` is called. */
async function inTime<T>(work: Promise<T>, giveUp?: { current: () => void }): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    const isLate = () => reject(new UnreachableError());
    timer = setTimeout(isLate, EXPORT_WAIT_MS);
    if (giveUp) {
      giveUp.current = isLate;
    }
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}
