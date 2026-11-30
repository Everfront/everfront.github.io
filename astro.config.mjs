// @ts-check
import { defineConfig } from "astro/config";
import svelte from "@astrojs/svelte";

export default defineConfig({
  site: "https://everfront.in",
  integrations: [svelte()],
  vite: {
    // ECharts (~600 kB, ~200 kB gzipped) is one chunk, loaded only when a chart is drawn
    build: { chunkSizeWarningLimit: 700 },
  },
});
