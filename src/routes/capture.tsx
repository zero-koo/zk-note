/** The page of the desktop app's 빠른 캡처 window (ADR-0045). Anywhere else there is no such screen. */

import { createFileRoute, Navigate } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { CaptureWindow } from "~/components/capture/CaptureWindow.tsx";
import { usePlatform } from "~/lib/platform/index.tsx";

export const Route = createFileRoute("/capture")({
  component: CapturePage,
});

function CapturePage(): ReactElement {
  const { capture } = usePlatform();
  return capture ? <CaptureWindow capture={capture} /> : <Navigate to="/" replace={true} />;
}
