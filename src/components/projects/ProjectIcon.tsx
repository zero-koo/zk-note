/** The dot of a 프로젝트 in the color it was given (DESIGN.md 「프로젝트 색」), gray without one. */
import type { ReactElement } from "react";
import type { ProjectColor } from "../../../convex/projectColors";
import { SaidAs } from "../layout/SaidAs";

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
const COLOR_CLASS: Record<ProjectColor, string> = {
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
      <span className="truncate">{project.name}</span>
    </span>
  );
}

/** A 프로젝트 or a 묶음 listed under what it is in: its own part of the name, read aloud whole. */
export function OwnName({ name, path, className }: { name: string; path: string; className: string }): ReactElement {
  if (name === path) return <span className={className}>{name}</span>;
  return (
    <SaidAs className={className} label={path}>
      {name}
    </SaidAs>
  );
}
