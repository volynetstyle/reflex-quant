// Cells for the cross-engine runner (bench/engines/run.mjs).
//
//   node bench/build.mjs [--main <checkout>] && node bench/engines/build.mjs
//
// .cache/engines/harness.mjs bundles the scenario suites and the shell
// protocol (bench/engines/shell.mjs). The runtime bundles are not rebuilt:
// each cell is a two-line module that imports one runtime's bench bundle
// (.cache/bench/<runtime>/index.mjs, byte-identical to what Node measures)
// and runs one scenario. A shell runs a cell as a module: `sm -m <cell>`,
// `jsc -m <cell>`, `node <cell>`.
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { cells, runtimes } from "./cells.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const out = path.join(root, ".cache/engines");
const esbuild = createRequire(path.join(root, "package.json"))("esbuild");

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
await esbuild.build({
  stdin: {
    contents: `import { suites } from ${JSON.stringify(path.join(root, "bench/suites.mjs").replaceAll("\\", "/"))};
import { measure } from ${JSON.stringify(path.join(root, "bench/engines/shell.mjs").replaceAll("\\", "/"))};
export function run(api, suite, id, verify) {
  const scenario = suites[suite].find((s) => s.id === id);
  if (scenario === undefined) throw new Error("unknown scenario " + suite + "/" + id);
  measure(api, suite, scenario, verify);
}
`,
    resolveDir: root,
    loader: "js",
  },
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  outfile: path.join(out, "harness.mjs"),
  logLevel: "warning",
});

const present = runtimes.filter((r) => existsSync(path.join(root, ".cache/bench", r, "index.mjs")));
for (const runtime of present) {
  for (const [suite, id] of cells) {
    const dir = path.join(out, "cells", runtime, suite);
    mkdirSync(dir, { recursive: true });
    for (const verify of [false, true]) {
      writeFileSync(path.join(dir, `${id}${verify ? ".verify" : ""}.mjs`),
        `import * as api from "../../../../bench/${runtime}/index.mjs";\n` +
        `import { run } from "../../../harness.mjs";\n` +
        `run(api, ${JSON.stringify(suite)}, ${JSON.stringify(id)}, ${verify});\n`);
    }
  }
}
const manifest = path.join(root, ".cache/bench/manifest.json");
writeFileSync(path.join(out, "manifest.json"), JSON.stringify({
  runtimes: present, cells,
  bench: existsSync(manifest) ? JSON.parse(readFileSync(manifest, "utf8")) : null,
}, null, 2) + "\n");
console.log(`engine cells: ${present.join(", ")} x ${cells.length}`);
