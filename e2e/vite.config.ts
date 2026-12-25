import { mergeConfig } from "vite";
import base from "../vite.config.ts";

export default mergeConfig(base, { build: { outDir: ".e2e/app" } });
