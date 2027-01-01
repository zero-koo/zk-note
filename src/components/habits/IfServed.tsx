import { CatchBoundary } from "@tanstack/react-router";
import type { ReactElement, ReactNode } from "react";

/** Nothing, rather than no 노트 either, where the server does not have the functions of 습관 yet: a query of them throws. */
export const IfServed = ({ children }: { children: ReactNode }): ReactElement => (
  <CatchBoundary getResetKey={() => "never"} errorComponent={() => null}>
    {children}
  </CatchBoundary>
);
