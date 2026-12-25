/** `/notes/graph`: the 노트 and their links, or with `?note=` those tied to one (zk-note#144). */

import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { NoteGraphPage } from "~/components/notes/graph/NoteGraphPage.tsx";
import { graphSearch } from "~/components/notes/graph/search.ts";

export const Route = createFileRoute("/notes/graph")({
  validateSearch: graphSearch,
  component: GraphScreen,
});

function GraphScreen(): ReactElement {
  return <NoteGraphPage search={Route.useSearch()} />;
}
