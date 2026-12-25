/** The page of the desktop app's 빠른 캡처 window (ADR-0045). Anywhere else there is no such screen. */
import type { ReactElement } from "react";
import { createFileRoute, Navigate } from "@tanstack/react-router";
import { CaptureWindow } from "~/components/capture/CaptureWindow";
import { usePlatform } from "~/lib/platform";

export const Route = createFileRoute("/capture")({
  component: CapturePage,
});

function CapturePage(): ReactElement {
  const { capture } = usePlatform();
  return capture ? <CaptureWindow capture={capture} /> : <Navigate to="/" replace />;
}
