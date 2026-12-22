import type { ReactElement } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { ProjectList } from "~/components/projects/ProjectList";

export const Route = createFileRoute("/projects/")({
  component: ProjectsPage,
});

function ProjectsPage(): ReactElement {
  return (
    <main className="mx-auto max-w-[calc(var(--editor-measure)+96px)] px-[48px] pt-[48px] pb-[120px] mobile:px-[20px] mobile:pt-[24px] mobile:pb-[40px]">
      <ProjectList />
    </main>
  );
}
