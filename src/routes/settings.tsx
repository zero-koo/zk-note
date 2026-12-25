import type { ReactElement } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { ApiTokens } from "~/components/settings/ApiTokens";
import { AppInfo } from "~/components/settings/AppInfo";
import { AppearanceSettings } from "~/components/settings/AppearanceSettings";
import { CaptureSettings } from "~/components/settings/CaptureSettings";
import { GoogleCalendarSettings } from "~/components/settings/GoogleCalendarSettings";
import { ReminderSettings } from "~/components/settings/ReminderSettings";
import { ShortcutSettings } from "~/components/settings/ShortcutSettings";
import { TemplateSettings } from "~/components/settings/TemplateSettings";

export const Route = createFileRoute("/settings")({
  component: SettingsPage,
  // What the browser came back from Google with.
  validateSearch: ({ google }): { google?: string } => (typeof google === "string" ? { google } : {}),
});

function SettingsPage(): ReactElement {
  return (
    <main className="mx-auto max-w-[calc(var(--editor-measure)+96px)] px-[48px] pt-[48px] pb-[120px] mobile:px-[20px] mobile:pt-[24px] mobile:pb-[40px]">
      <h1 className="mb-[32px] text-[32px] leading-[1.25] font-bold tracking-[-0.025em] mobile:text-[26px]">설정</h1>
      <AppearanceSettings />
      <TemplateSettings />
      <ShortcutSettings />
      <CaptureSettings />
      <ReminderSettings />
      <AppInfo />
      <GoogleCalendarSettings />
      <ApiTokens />
    </main>
  );
}
