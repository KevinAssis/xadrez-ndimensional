import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";

export default defineConfig({
  plugins: [svelte()],
  server: {
    port: 5174,
    proxy: {
      "/api": {
        target: "http://localhost:4643",
        changeOrigin: true,
        // WebSocket do mesmo servidor (/api/ws) — sem isto, `new WebSocket`
        // não passa pelo proxy em dev e a conexão cairia na hora.
        ws: true,
      },
    },
  },
  resolve: {
    alias: {
      "@core": fileURLToPath(new URL("../core/src", import.meta.url)),
    },
  },
});
