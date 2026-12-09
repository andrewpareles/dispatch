import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Builds the renderer only; tsc compiles the main and preload processes.
export default defineConfig({
  root: "src/renderer",
  base: "./",
  plugins: [react()],
  build: {
    outDir: "../../dist/renderer",
    emptyOutDir: true,
    // The app loads from disk, not over a network: one chunk (React, Radix, Markdown), about 550 kB.
    chunkSizeWarningLimit: 600,
  },
});
