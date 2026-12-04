import { fileURLToPath } from "node:url";
import { defineConfig } from "astro/config";
import sitemap from "@astrojs/sitemap";
import { BASE, SITE, pageUpdated } from "./src/config.mjs";

export default defineConfig({
  site: SITE,
  base: BASE,
  trailingSlash: "always",
  build: { format: "directory", inlineStylesheets: "always" },
  vite: {
    resolve: {
      alias: [
        // Widgets that read the graph's own fields need their names: the production build mangles
        // them, the development build of the same version keeps them.
        {
          find: "reflex-quant/inspect",
          replacement: fileURLToPath(new URL("./node_modules/reflex-quant/dist/index.development.js", import.meta.url)),
        },
      ],
    },
  },
  integrations: [sitemap({
    serialize(item) {
      const path = new URL(item.url).pathname.slice(BASE.length) || "/";
      const updated = pageUpdated(path);
      return updated ? { ...item, lastmod: new Date(updated) } : item;
    },
  })],
});
