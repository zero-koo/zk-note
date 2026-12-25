/** `/tags?tag=여행/제주`. A 태그 may hold a `/`, so it is no part of the path. */

import { createFileRoute, redirect } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { TagPage } from "~/components/tags/TagPage.tsx";

export const Route = createFileRoute("/tags")({
  validateSearch: ({ tag }: Record<string, unknown>): { tag?: string } =>
    typeof tag === "string" && tag !== "" ? { tag: tag.normalize("NFC") } : {},
  beforeLoad: ({ search }) => {
    if (search.tag === undefined) {
      throw redirect({ to: "/notes" });
    }
  },
  component: TagScreen,
});

function TagScreen(): ReactElement {
  const { tag = "" } = Route.useSearch();
  return (
    <main className="mx-auto max-w-[calc(var(--editor-measure)+96px)] px-[48px] pt-[32px] pb-[120px] mobile:px-[20px] mobile:pt-[16px] mobile:pb-[40px]">
      <TagPage key={tag} tag={tag} />
    </main>
  );
}
