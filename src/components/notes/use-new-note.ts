import { useNavigate } from "@tanstack/react-router";
import type { InProject } from "~/lib/drafts/edits.ts";
import { NEW_NOTE_TITLE } from "~/lib/note-title.ts";
import { useDrafts } from "../drafts/drafts-context.ts";

/** Makes a 노트, in `project` if one is given, and opens it, in place of the screen now open if `replace`. */
export function useNewNote({ replace }: { replace?: true } = {}): (project: InProject) => void {
  const { outbox } = useDrafts();
  const navigate = useNavigate();
  return (project) => {
    const noteId = outbox.makeNote(NEW_NOTE_TITLE, null, project);
    // Opened by its local id: waiting for the real one would leave what is typed next in the 노트 open now.
    void navigate({ to: "/notes/$noteId", params: { noteId }, state: { isNewNote: true }, replace });
  };
}
