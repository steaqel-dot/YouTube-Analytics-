import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// GitHub Pages serves the app under /<repo>/.
export default defineConfig({
  base: "/YouTube-Analytics-/",
  plugins: [react(), tailwindcss()],
  build: { target: "es2022", sourcemap: false },
});
