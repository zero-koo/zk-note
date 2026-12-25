/** `/notes/graph`: the 노트 and their links, or with `?note=` those tied to one (zk-note#144). */
import type { ReactElement } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { NoteGraphPage } from "~/components/notes/graph/NoteGraphPage";
import { graphSearch } from "~/components/notes/graph/search";

export const Route = createFileRoute("/notes/graph")({
  validateSearch: graphSearch,
  component: GraphScreen,
});

function GraphScreen(): ReactElement {
  return <NoteGraphPage search={Route.useSearch()} />;
}
