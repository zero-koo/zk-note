import type { ReactElement } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { PAGE } from "~/components/layout/ui";
import { TemplateList } from "~/components/templates/TemplateList";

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
