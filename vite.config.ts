import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { buildInfo } from "./release/build-info.ts";
import { serviceWorker } from "./service-worker/plugin.ts";

/**
 * Changes whenever the shape of a query's result may have: the app drops what
 * it kept on the device under another value (ADR-0026, src/lib/device-cache.ts).
 */
function convexVersion(): string {
  const dir = resolve(import.meta.dirname, "convex");
  const sources = readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts") && !file.startsWith("_generated"))
    .sort();
  const hash = createHash("sha256");
  for (const file of sources) {
    hash.update(file).update(readFileSync(join(dir, file)));
  }
  return hash.digest("hex").slice(0, 16);
}

// https://vitejs.dev/config/
export default defineConfig({
  define: { __CONVEX_VERSION__: JSON.stringify(convexVersion()) },
  plugins: [
    // TanStack Start with SPA mode enabled.
    // - spa.enabled: prerenders a single HTML shell (no Node server needed).
    // - spa.prerender.outputPath = "/index": the shell lands at dist/client/index.html
    //   so Tauri's WebView can load it directly via the custom protocol.
    // tanstackStart MUST be listed before react().
    tanstackStart({
      spa: {
        enabled: true,
        prerender: {
          outputPath: "/index",
        },
      },
    }),
    react(),
    tailwindcss(),
    serviceWorker(),
    buildInfo(),
  ],
  resolve: {
    alias: {
      "~": resolve(import.meta.dirname, "./src"),
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    // The desktop app allows `data:` for images only (its CSP, src-tauri/tauri.conf.json), and Vite inlines files under 4KB as `data:` URLs.
    assetsInlineLimit: 0,
  },
  server: {
    port: 3000,
    strictPort: true,
  },
  preview: {
    port: 3000,
    strictPort: true,
  },
});
