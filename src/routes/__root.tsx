import type { ReactNode } from "react";
import {
  createRootRoute,
  Outlet,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { ConvexClientProvider } from "~/lib/convex";
import { PlatformProvider } from "~/lib/platform";
import { AuthGate } from "~/components/auth/AuthGate";
import { AppShell } from "~/components/layout/AppShell";
import { DraftsProvider } from "~/components/drafts/DraftsProvider";
import { QueryCacheProvider } from "~/lib/query-cache";
import { UpdatePrompt } from "~/components/UpdatePrompt";
import "pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css";
import "@fontsource-variable/jetbrains-mono";
import "../styles/globals.css";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1.0, viewport-fit=cover" },
      { title: "ZK-Note" },
    ],
  }),
  component: RootLayout,
});

function RootLayout() {
  return (
    <RootDocument>
      {/* PlatformProvider outermost: the platform adapter must resolve even
          when the Convex URL is missing/invalid (AC #2 holds independently
          of AC #5's error screen). UpdatePrompt sits inside it (it needs
          usePlatform) but outside Convex — the update channel shares no data
          or auth with the backend (ADR-0006). */}
      <PlatformProvider>
        <ConvexClientProvider>
          {/* AuthGate innermost of the three: it needs the Convex auth context
              to know whether anyone is signed in, and SignInScreen needs the
              platform adapter to hand the OAuth flow off. Every route lives
              behind it, so no page can open a subscription while signed out
              (ADR-0002). The gates stay three separate things on purpose —
              ADR-0008. QueryCacheProvider sits inside the gate so logout
              unmounts it and drops every held subscription (ADR-0016). */}
          <AuthGate>
            <QueryCacheProvider>
              <DraftsProvider>
                <AppShell>
                  <Outlet />
                </AppShell>
              </DraftsProvider>
            </QueryCacheProvider>
          </AuthGate>
        </ConvexClientProvider>
        <UpdatePrompt />
      </PlatformProvider>
    </RootDocument>
  );
}

function RootDocument({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        <div id="app-root">
          {children}
        </div>
        <Scripts />
      </body>
    </html>
  );
}
