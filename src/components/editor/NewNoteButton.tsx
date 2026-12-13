/**
 * Creates an empty 노트 and opens it. A stopgap way in to the 노트 screen
 * until the folder tree (#7) offers its own.
 */

import type { ReactElement } from "react";
import { useMutation } from "convex/react";
import { useNavigate } from "@tanstack/react-router";
import { api } from "../../../convex/_generated/api";

export function NewNoteButton(): ReactElement {
  const create = useMutation(api.notes.create);
  const navigate = useNavigate();

  return (
    <button
      type="button"
      className="rounded bg-accent px-3 py-1.5 text-sm text-white hover:bg-accent-hover"
      onClick={async () => {
        const noteId = await create({ title: "", content: "" });
        await navigate({ to: "/notes/$noteId", params: { noteId } });
      }}
    >
      새 노트
    </button>
  );
}
