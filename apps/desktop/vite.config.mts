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
  },
});
