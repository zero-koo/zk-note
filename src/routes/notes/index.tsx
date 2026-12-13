import { createFileRoute } from "@tanstack/react-router";
import { NewNoteButton } from "~/components/editor/NewNoteButton";

export const Route = createFileRoute("/notes/")({
  component: NotesIndexPage,
});

function NotesIndexPage() {
  return (
    <main className="p-8">
      <h1 className="mb-4 text-2xl font-bold">Notes</h1>
      <NewNoteButton />
    </main>
  );
}
