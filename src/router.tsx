import { createRouter } from "@tanstack/react-router";
import { watchArrivals } from "./components/notes/note-arrival";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  const router = createRouter({
    routeTree,
    scrollRestoration: true,
  });
  // The prerendered shell has no history (vite.config.ts).
  if (typeof window !== "undefined") watchArrivals(router.history);
  return router;
}
