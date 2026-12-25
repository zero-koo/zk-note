import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { TemplatePage } from "~/components/templates/TemplatePage.tsx";

export const Route = createFileRoute("/templates/$templateId")({
  component: TemplateScreen,
});

function TemplateScreen(): ReactElement {
  const { templateId } = Route.useParams();
  return <TemplatePage key={templateId} templateId={templateId} />;
}
