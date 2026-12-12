import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

export default defineConfig({
  build: {
    rollupOptions: {
      output: { manualChunks: { react: ["react", "react-dom/client"] } },
    },
  },
  plugins: [
    react(),
    tailwind(),
    {
      name: "version-offline-shell",
      generateBundle(_, bundle) {
        const template = readFileSync("scripts/sw-template.js", "utf8");
        const hash = createHash("sha256").update(template);
        for (const file of Object.keys(bundle).sort()) hash.update(file);
        for (const file of [
          "app.webmanifest",
          "icon-192.png",
          "icon-512.png",
          "stitchbill-logo.png",
        ]) {
          hash.update(readFileSync("public/" + file));
        }
        hash.update(readFileSync("index.html"));
        this.emitFile({
          type: "asset",
          fileName: "sw.js",
          source: template.replace(
            "__BUILD__",
            hash.digest("hex").slice(0, 16),
          ),
        });
      },
    },
  ],
});
