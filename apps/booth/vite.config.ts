import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const agent = process.env.CADDIE_AGENT ?? "http://127.0.0.1:8765";

// In dev, Vite proxies /ws and /health to the local booth agent.
// In production the agent serves the built app itself, so everything is same-origin.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/ws": { target: agent, ws: true },
      "/health": agent,
    },
  },
  build: { outDir: "dist", sourcemap: true },
});
