import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { Favorites } from "~/components/favorites/Favorites.tsx";
import { useIsMobile } from "~/components/layout/use-mobile.ts";
import { ProjectList } from "~/components/projects/ProjectList.tsx";

export const Route = createFileRoute("/projects/")({
  component: ProjectsPage,
});

function ProjectsPage(): ReactElement {
  const isMobile = useIsMobile();
  return (
    <main className="mx-auto max-w-[calc(var(--editor-measure)+96px)] px-[48px] pt-[48px] pb-[120px] mobile:px-[20px] mobile:pt-[24px] mobile:pb-[40px]">
      {isMobile && <Favorites className="-mx-[8px] -mt-[12px] pb-[20px]" />}
      <ProjectList />
    </main>
  );
}
