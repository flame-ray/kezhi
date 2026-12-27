import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    host: "127.0.0.1",
    port: 1420,
    strictPort: true,
    watch: {
      // Native build outputs can be locked by the Windows linker.
      ignored: ["**/src-tauri/**", "**/*.apk", "**/*.apk.idsig"],
    },
  },
  envPrefix: ["VITE_", "TAURI_"],
  build: {
    target: "chrome105",
    minify: "esbuild",
    // Tauri embeds the whole dist folder. Keep debug maps out of release packages.
    sourcemap: false,
    rollupOptions: {
      output: { manualChunks: { react: ["react", "react-dom/client"] } },
    },
  },
});
