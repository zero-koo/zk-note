import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { PAGE } from "~/components/layout/ui.ts";
import { TemplateList } from "~/components/templates/TemplateList.tsx";

export const Route = createFileRoute("/templates/")({
  component: TemplatesPage,
});

function TemplatesPage(): ReactElement {
  return (
    <main className={PAGE}>
      <TemplateList />
    </main>
  );
}
