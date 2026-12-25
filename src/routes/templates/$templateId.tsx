import type { ReactElement } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { TemplatePage } from "~/components/templates/TemplatePage";

export const Route = createFileRoute("/templates/$templateId")({
  component: TemplateScreen,
});

function TemplateScreen(): ReactElement {
  const { templateId } = Route.useParams();
  return <TemplatePage key={templateId} templateId={templateId} />;
}
