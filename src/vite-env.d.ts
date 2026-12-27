/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Convex deployment URL, e.g. https://elated-chipmunk-307.convex.cloud */
  readonly VITE_CONVEX_URL?: string;
  /** The package name of the Android app to talk to, where it is not that of android/app.json (ADR-0057). */
  readonly VITE_ANDROID_APP?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
