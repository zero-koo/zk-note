import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { ProjectPage } from "~/components/projects/ProjectPage.tsx";

export const Route = createFileRoute("/projects/$projectId")({
  component: ProjectScreen,
});

function ProjectScreen(): ReactElement {
  const { projectId } = Route.useParams();
  return <ProjectPage key={projectId} projectId={projectId} />;
}
