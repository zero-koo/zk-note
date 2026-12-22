import type { ReactElement } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { ProjectPage } from "~/components/projects/ProjectPage";

export const Route = createFileRoute("/projects/$projectId")({
  component: ProjectScreen,
});

function ProjectScreen(): ReactElement {
  const { projectId } = Route.useParams();
  return (
    <main className="mx-auto max-w-[calc(var(--editor-measure)+96px)] px-[48px] pt-[32px] pb-[120px] mobile:px-[20px] mobile:pt-[16px] mobile:pb-[40px]">
      <ProjectPage key={projectId} projectId={projectId} />
    </main>
  );
}
