/** The dot of a 프로젝트 in the color it was given (DESIGN.md 「프로젝트 색」), gray without one. */
import type { ReactElement } from "react";
import type { ProjectColor } from "../../../convex/projectColors.ts";
import { SaidAs } from "../layout/SaidAs.tsx";
import { cutName } from "./project-tree.ts";

export const COLOR_LABEL: Record<ProjectColor, string> = {
  red: "빨강",
  orange: "주황",
  yellow: "노랑",
  green: "초록",
  teal: "청록",
  purple: "보라",
  pink: "분홍",
};

/** Written out, since Tailwind only makes the classes it finds in the source. */
export const COLOR_CLASS: Record<ProjectColor, string> = {
  red: "text-project-red",
  orange: "text-project-orange",
  yellow: "text-project-yellow",
  green: "text-project-green",
  teal: "text-project-teal",
  purple: "text-project-purple",
  pink: "text-project-pink",
};

export function ProjectIcon({ color, size = 14 }: { color: ProjectColor | undefined; size?: 12 | 14 | 20 }): ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 12 12"
      fill="currentColor"
      aria-hidden="true"
      className={`shrink-0 ${color === undefined ? "text-subtle" : COLOR_CLASS[color]}`}
    >
      <circle cx="6" cy="6" r="3.5" />
    </svg>
  );
}

/** A 프로젝트's whole name on one line. Short of room, what it is under is cut before its own part is. */
export function WholeName({ name, className = "" }: { name: string; className?: string }): ReactElement {
  const { above, own } = cutName(name);
  if (above === "") {
    return <span className={`min-w-0 truncate ${className}`}>{name}</span>;
  }
  return (
    // Read aloud from one piece: two side by side are read with a blank between them.
    <span className={`relative flex min-w-0 ${className}`}>
      <span aria-hidden="true" className="flex min-w-0">
        {/* Never less than its first letter or the 「…」 for it. */}
        <span className={`shrink-[9999] truncate whitespace-pre ${above.length > 2 ? "min-w-[1em]" : "min-w-max"}`}>
          {above}
        </span>
        <span className="truncate whitespace-pre">{own}</span>
      </span>
      <span className="sr-only">{name}</span>
    </span>
  );
}

/** Which 프로젝트 a 태스크 in a list is in. `className` sets how wide the name may get. */
export function ProjectName({
  project,
  className = "",
}: {
  project: { name: string; color?: ProjectColor };
  className?: string;
}): ReactElement {
  return (
    <span title={project.name} className={`flex min-w-0 items-center gap-[3px] text-[12px] text-muted ${className}`}>
      <ProjectIcon color={project.color} size={12} />
      <WholeName name={project.name} />
    </span>
  );
}

/** A 프로젝트 or a 묶음 listed under what it is in: its own part of the name, read aloud whole. */
export function OwnName({ name, fullName, className }: { name: string; fullName: string; className: string }): ReactElement {
  if (name === fullName) {
    return <span className={className}>{name}</span>;
  }
  return (
    <SaidAs className={className} label={fullName}>
      {name}
    </SaidAs>
  );
}
