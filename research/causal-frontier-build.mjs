// Bundles for the causal-frontier study: a source tree with the research
// counters, optionally with source edits (an edit whose anchor moved throws).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const root = path.resolve(import.meta.dirname, "..");
const esbuild = createRequire(path.join(root, "package.json"))("esbuild");

export async function build(name, src, edits = [], development = false) {
  const out = path.join(root, ".cache/causal-frontier");
  mkdirSync(out, { recursive: true });
  const at = (file) => JSON.stringify(path.join(src, file).replaceAll("\\", "/"));
  const entry = path.join(out, `${name}.entry.mjs`);
  writeFileSync(entry, `export * from ${at("index.ts")};\nexport { stats, idle } from ${at("kernel.ts")};\n`);
  const outfile = path.join(out, `${name}.mjs`);
  const applied = new Set();
  await esbuild.build({
    entryPoints: [entry], bundle: true, format: "esm", platform: "neutral", target: "es2022",
    minifySyntax: true, logLevel: "warning", outfile,
    define: { __STATS__: "true", __DEV__: String(development) },
    plugins: [{
      name: "edits",
      setup(b) {
        b.onLoad({ filter: /src[\\/][a-z]+\.ts$/ }, ({ path: file }) => {
          let text = readFileSync(file, "utf8");
          for (const [i, [from, to]] of edits.entries()) {
            if (!text.includes(from)) continue;
            text = text.replaceAll(from, () => to);
            applied.add(i);
          }
          return { contents: text, loader: "ts" };
        });
      },
    }],
  });
  if (applied.size !== edits.length) throw new Error(`${name}: an anchor moved`);
  return import(pathToFileURL(outfile).href);
}
