import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [
      { find: /^@cherrystudio\/ui$/, replacement: fileURLToPath(new URL("./src/cherry/ui.ts", import.meta.url)) },
      { find: /^@renderer\/(.*)$/, replacement: fileURLToPath(new URL("./src/cherry/shims/$1", import.meta.url)) },
      { find: /^@cherrystudio\/ui\/(.*)$/, replacement: fileURLToPath(new URL("./vendor/cherry-ui/src/$1", import.meta.url)) }],
  },
  server: {
    port: 5173,
    proxy: {
      "/api": { target: "http://127.0.0.1:8484", ws: true },
      "/installer.sh": "http://127.0.0.1:8484",
    },
  },
  build: { outDir: "dist", sourcemap: false, chunkSizeWarningLimit: 900 },
});
