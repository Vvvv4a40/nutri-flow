import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// the api of the dev server; vite forwards /api there, so the browser sees one origin and the cookie works without cors
const apiUrl = process.env.NUTRIFLOW_API_URL ?? "http://localhost:5198";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": { target: apiUrl, changeOrigin: false },
    },
  },
  preview: {
    port: 4173,
    strictPort: true,
    proxy: {
      "/api": { target: apiUrl, changeOrigin: false },
    },
  },
  build: {
    target: "es2023",
    sourcemap: false,
  },
  test: {
    environment: "jsdom",
    setupFiles: ["src/test/setup.ts"],
    restoreMocks: true,
  },
});
