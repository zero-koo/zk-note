import type { ReactElement } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { ProjectPage } from "~/components/projects/ProjectPage";

export const Route = createFileRoute("/projects/$projectId")({
  component: ProjectScreen,
});

function ProjectScreen(): ReactElement {
  const { projectId } = Route.useParams();
  return <ProjectPage key={projectId} projectId={projectId} />;
}
