/** The ties of the 노트 그래프 in words, for who cannot see it or wants to read them: each 노트 by name, with what it links to and what links to it. */

import { Link } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { known } from "~/lib/known.ts";
import type { Id } from "../../../../convex/_generated/dataModel.js";
import { useNewIds } from "../../drafts/new-ids.ts";
import { Icon } from "../../layout/icons.tsx";
import { FOCUS_RING } from "../../layout/ui.ts";
import { ProjectName } from "../../projects/ProjectIcon.tsx";
import { useProjectOf } from "../../projects/use-project-of.ts";
import { noteName } from "../note-name.ts";
import type { NoteGraph } from "./note-graph.ts";

const byName = new Intl.Collator("ko", { numeric: true }).compare;

export function NoteGraphList({ graph }: { graph: NoteGraph }): ReactElement {
  const { keyOf } = useNewIds();
  const projectOf = useProjectOf();
  const rows = graph.nodes.map((node) => ({ ...node, name: noteName(node.note.title, node.note.isDailyNote) }));
  const names = new Map(rows.map(({ note, name }) => [note._id, name]));
  const namesOf = (ids: readonly Id<"notes">[]) =>
    ids
      .map((id) => known(names.get(id), "the name of a 노트 tied to one shown"))
      .sort(byName)
      .join(", ");
  return (
    <ul aria-label="이어진 노트" className="-mx-[8px]">
      {rows
        .sort((a, b) => byName(a.name, b.name))
        .map(({ note: { _id, isDailyNote, projectId }, name, to, from }) => {
          const project = projectOf(projectId);
          return (
            // Drawn as it is scrolled to: there may be thousands.
            <li key={keyOf(_id)} className="pb-[8px] [contain-intrinsic-size:auto_72px] [content-visibility:auto]">
              <Link
                to="/notes/$noteId"
                params={{ noteId: _id }}
                className={`flex min-h-[32px] items-center gap-[8px] rounded-md px-[8px] text-[14px] font-medium hover:bg-hover pointer-coarse:min-h-[44px] ${FOCUS_RING}`}
              >
                <Icon name={isDailyNote ? "calendar" : "file"} className="shrink-0 text-subtle" />
                <span className="min-w-0 flex-1 truncate">{name}</span>
                {project && <ProjectName project={project} className="max-w-[45%] shrink-0" />}
              </Link>
              <div className="pr-[8px] pl-[32px] text-[13px] leading-[1.5] break-keep wrap-anywhere text-muted">
                {to.length > 0 && <p>이 노트가 가리키는 노트: {namesOf(to)}</p>}
                {from.length > 0 && <p>이 노트를 가리키는 노트: {namesOf(from)}</p>}
                {to.length + from.length === 0 && <p>이어진 노트 없음</p>}
              </div>
            </li>
          );
        })}
    </ul>
  );
}
