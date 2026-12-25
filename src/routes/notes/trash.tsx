import { createFileRoute } from "@tanstack/react-router";
import { NoteTrash } from "~/components/notes/NoteTrash.tsx";

export const Route = createFileRoute("/notes/trash")({
  component: NoteTrash,
});
