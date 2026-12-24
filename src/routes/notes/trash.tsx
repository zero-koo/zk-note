import { createFileRoute } from "@tanstack/react-router";
import { NoteTrash } from "~/components/notes/NoteTrash";

export const Route = createFileRoute("/notes/trash")({
  component: NoteTrash,
});
