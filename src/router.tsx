import { createRouter } from "@tanstack/react-router";
import { ScreenError } from "./components/layout/ScreenError.tsx";
import { SCREEN_SCROLLER } from "./components/layout/screen.ts";
import { watchArrivals } from "./components/notes/note-arrival.ts";
import { keepChosenFonts, watchTheme } from "./lib/appearance.ts";
import { watchInstall } from "./lib/install.ts";
import { routeTree } from "./routeTree.gen.ts";

export function getRouter() {
  const router = createRouter({
    routeTree,
    scrollRestoration: true,
    scrollToTopSelectors: [SCREEN_SCROLLER],
    defaultErrorComponent: ScreenError,
  });
  // The prerendered shell has no history (vite.config.ts).
  if (typeof globalThis.window !== "undefined") {
    watchArrivals(router.history);
    watchInstall();
    void keepChosenFonts();
    watchTheme();
    // A screen whose file a deployment took away. The router would reload the page by itself, unless the error is not
    // thrown (ADR-0031).
    globalThis.addEventListener("vite:preloadError", (event) => event.preventDefault());
  }
  return router;
}
