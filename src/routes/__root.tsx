import { createRootRoute, HeadContent, Outlet, Scripts, useLocation } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { AuthGate } from "~/components/auth/AuthGate.tsx";
import { ForgetGoogle } from "~/components/calendar/ForgetGoogle.tsx";
import { DraftsProvider } from "~/components/drafts/DraftsProvider.tsx";
import { FollowNames } from "~/components/drafts/new-ids.ts";
import { ReloadGuard } from "~/components/drafts/ReloadGuard.tsx";
import { TakeShared } from "~/components/drafts/TakeShared.tsx";
import { AppShell } from "~/components/layout/AppShell.tsx";
import { BootLoading, LoadingStatus } from "~/components/layout/loading.tsx";
import { KeepDueReminder } from "~/components/reminders/KeepDueReminder.tsx";
import { TellAgain } from "~/components/reminders/TellAgain.tsx";
import { UpdatePrompt } from "~/components/UpdatePrompt.tsx";
import { UpdatesProvider } from "~/components/updates.tsx";
import { KEEP_ANDROID_PORT } from "~/lib/android-app.ts";
import { APPLY_APPEARANCE } from "~/lib/appearance.ts";
import { ConvexClientProvider } from "~/lib/convex.tsx";
import { PlatformProvider, usePlatform } from "~/lib/platform/index.tsx";
import { CAPTURE_PATH } from "~/lib/platform/types.ts";
import { CANVAS, STARTUP_IMAGES } from "~/lib/startup-images.ts";
import "pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css";
import "@fontsource-variable/jetbrains-mono";
import "../styles/fonts.css";
import "../styles/globals.css";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      {
        name: "viewport",
        // Android's keyboard then makes the page shorter instead of covering its foot. iOS ignores the last one.
        content: "width=device-width, initial-scale=1.0, viewport-fit=cover, interactive-widget=resizes-content",
      },
      { title: "ZK-Note" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-title", content: "ZK-Note" },
      // The page starts below the status bar, which takes the theme color.
      { name: "apple-mobile-web-app-status-bar-style", content: "default" },
    ],
    // 파일은 `pnpm icons` 가 만든다. 브라우저는 파비콘을 주소로 기억한다. 설치한 앱의 아이콘도 매니페스트의 주소가 바뀌어야 새로 받는다. 그림을 바꾸면 그 주소의 `v` 를 올린다.
    links: [
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "icon", href: "/favicon.svg?v=2", type: "image/svg+xml", sizes: "any" },
      { rel: "icon", href: "/favicon-32.png?v=2", type: "image/png", sizes: "32x32" },
      // Android Chrome 은 네 모서리가 불투명한 그림에 여백을 두른다. 이것이 없으면 apple-touch-icon 을 쓴다.
      { rel: "icon", href: "/icon-192.png?v=3", type: "image/png", sizes: "192x192" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png?v=3", sizes: "180x180" },
      ...STARTUP_IMAGES.map(({ href, media }) => ({ rel: "apple-touch-startup-image", href, media })),
    ],
    scripts: [{ children: APPLY_APPEARANCE }, { children: KEEP_ANDROID_PORT }],
  }),
  component: RootLayout,
});

function RootLayout() {
  return (
    <RootDocument>
      <LoadingStatus />
      {/* PlatformProvider outermost: the platform adapter must resolve even
          when the Convex URL is missing/invalid (AC #2 holds independently
          of AC #5's error screen). UpdatePrompt sits inside it (it needs
          usePlatform) but outside Convex — the update channel shares no data
          or auth with the backend (ADR-0006). */}
      <PlatformProvider fallback={<BootLoading />}>
        <Page />
      </PlatformProvider>
    </RootDocument>
  );
}

function Page() {
  const { capture } = usePlatform();
  const isCapture = useLocation({ select: ({ pathname }) => pathname === CAPTURE_PATH });
  // It must open at once, logged in or not, and reads nothing of the 사용자's.
  if (capture && isCapture) {
    return <Outlet />;
  }
  return (
    <UpdatesProvider>
      <ConvexClientProvider>
        {/* AuthGate innermost of the three: it needs the Convex auth context
            to know whether anyone is signed in, and SignInScreen needs the
            platform adapter to hand the OAuth flow off. Every other route lives
            behind it, so no page can open a subscription while signed out
            (ADR-0002). The gates stay three separate things on purpose —
            ADR-0008. */}
        <AuthGate>
          <DraftsProvider>
            <FollowNames />
            <ReloadGuard />
            <ForgetGoogle />
            <KeepDueReminder />
            <TellAgain />
            <TakeShared />
            <AppShell>
              <Outlet />
            </AppShell>
          </DraftsProvider>
        </AuthGate>
      </ConvexClientProvider>
      <UpdatePrompt />
    </UpdatesProvider>
  );
}

function RootDocument({ children }: Readonly<{ children: ReactNode }>) {
  return (
    // The script in <head> has set its style by the time React sees it.
    <html lang="en" suppressHydrationWarning={true}>
      <head>
        <HeadContent />
        {/* Not in `head`, which keeps one meta of a name. A chosen theme puts its own before these (ADR-0037). */}
        <meta name="theme-color" media="(prefers-color-scheme: light)" content={CANVAS.light} />
        <meta name="theme-color" media="(prefers-color-scheme: dark)" content={CANVAS.dark} />
      </head>
      <body>
        {/* biome-ignore lint/correctness/useUniqueElementIds: There is one page, and globals.css finds it by this. */}
        <div id="app-root">{children}</div>
        <Scripts />
      </body>
    </html>
  );
}
