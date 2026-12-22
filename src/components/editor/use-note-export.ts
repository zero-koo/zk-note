/**
 * Saves a 노트 as a `.md` file, for the 노트 screen's menu and the sidebar.
 */

import { useRef, useState } from "react";
import { useConvex } from "convex/react";
import type { NoteToExport } from "~/lib/editor/export-note";
import { usePlatform } from "~/lib/platform";

export function useNoteExport() {
  const convex = useConvex();
  const platform = usePlatform();
  const [exporting, setExporting] = useState(false);
  const running = useRef(false);

  /**
   * Resolves once the file is saved or the 사용자 cancels, and rejects when
   * it could not be made. Does nothing while another export is under way.
   */
  const run = async (read: () => NoteToExport | Promise<NoteToExport>): Promise<void> => {
    if (running.current) return;
    running.current = true;
    setExporting(true);
    try {
      const note = await read();
      // Loaded when first used: the sidebar is on every screen, the markdown writer is not.
      const { exportNote } = await import("~/lib/editor/export-note");
      const { fileName, markdown } = await exportNote(convex, note);
      await platform.saveFile(fileName, new Blob([markdown], { type: "text/markdown;charset=utf-8" }));
    } finally {
      running.current = false;
      setExporting(false);
    }
  };
  return { exporting, run };
}
