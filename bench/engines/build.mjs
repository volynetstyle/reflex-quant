// Bundles for run.mjs, in .cache/engines:
//
//   node bench/engines/build.mjs <name>=<checkout> [...]
//
// Each version is bundled as its release is (bench/bundler.mjs). The last one is
// there twice, as `<name>-again`, for the noise. A shell resolves no package and
// takes no arguments the way Node does, so each cell is a module of a few lines.
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { bundle, checkouts } from "../tools/counted.mjs";
import { rows } from "./cells.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const out = path.join(root, ".cache/engines");
const refs = checkouts(process.argv.slice(2));

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
await createRequire(import.meta.url)("esbuild").build({
  stdin: {
    contents: `import { suites } from "../suites.mjs";
import { measure } from "./shell.mjs";
export function run(api, suite, id, verify, plan) {
  measure(api, suites[suite].find((scenario) => scenario.id === id), verify, plan);
}
`,
    resolveDir: import.meta.dirname,
    loader: "js",
  },
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  outfile: path.join(out, "harness.mjs"),
  logLevel: "warning",
});

const builds = [];
const add = (name, file) => {
  const dir = path.join(out, name);
  mkdirSync(dir, { recursive: true });
  copyFileSync(file, path.join(dir, "quant.mjs"));
  for (const [suite, id] of rows) {
    for (const verify of [false, true]) {
      writeFileSync(path.join(dir, `${suite}.${id}${verify ? ".verify" : ""}.mjs`), `import * as api from "./quant.mjs";\nimport { run } from "../harness.mjs";\nrun(api, ${JSON.stringify(suite)}, ${JSON.stringify(id)}, ${verify});\n`);
    }
  }
  builds.push(name);
};
let last;
for (const [name, checkout] of refs) add(name, (last = await bundle(name, checkout)));
add(`${refs.at(-1)[0]}-again`, last);
writeFileSync(path.join(out, "manifest.json"), JSON.stringify({ builds, rows }) + "\n");
console.log(`${builds.join(", ")}: ${rows.length} rows`);
