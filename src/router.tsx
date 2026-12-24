import { createRouter } from "@tanstack/react-router";
import { SCREEN_SCROLLER } from "./components/layout/screen";
import { ScreenError } from "./components/layout/ScreenError";
import { watchArrivals } from "./components/notes/note-arrival";
import { keepChosenFonts, watchTheme } from "./lib/appearance";
import { watchInstall } from "./lib/install";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  const router = createRouter({
    routeTree,
    scrollRestoration: true,
    scrollToTopSelectors: [SCREEN_SCROLLER],
    defaultErrorComponent: ScreenError,
  });
  // The prerendered shell has no history (vite.config.ts).
  if (typeof window !== "undefined") {
    watchArrivals(router.history);
    watchInstall();
    void keepChosenFonts();
    watchTheme();
    // A screen whose file a deployment took away. The router would reload the page by itself, unless the error is not
    // thrown (ADR-0031).
    window.addEventListener("vite:preloadError", (event) => event.preventDefault());
  }
  return router;
}
