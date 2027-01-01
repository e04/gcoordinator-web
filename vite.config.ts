import { readdirSync } from "node:fs";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";
import tailwindcss from "@tailwindcss/vite";
// https://vite.dev/config/
export default defineConfig({
  test: { setupFiles: ["./wasm/setup.ts"] },
  base: "/gcoordinator-web/",
  define: {
    __EXAMPLE_FILES__: JSON.stringify(
      readdirSync(new URL("./public/example/", import.meta.url)).filter(
        (file) => file.endsWith(".py"),
      ),
    ),
  },
  plugins: [
    react({
      babel: {
        plugins: [["babel-plugin-react-compiler"]],
      },
    }),
    tailwindcss(),
  ],
  worker: {
    format: "es",
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
