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
    // The app loads from disk, not over a network. The startup chunk (React, Radix, TanStack
    // Query, dnd-kit, the split view) is about 520 kB; the chat view with the AI SDK, and the
    // terminal with xterm.js, are separate chunks that load on first use.
    chunkSizeWarningLimit: 600,
  },
});
