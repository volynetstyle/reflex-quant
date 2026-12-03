// Builds the interpreter-lever study into .cache/interp/:
//
//   variants/<v>/index.mjs  src/ copied, edited by variants.mjs and bundled like
//                           the bench bundles (esbuild ESM, minified, no counters)
//   variants/aa/index.mjs   a byte-identical copy of base: the noise floor
//   harness.mjs             bench scenarios + mechanisms + custom.mjs + shell.mjs
//   cells/<v>/<suite>/<id>[.verify].mjs  one ES module per measurement
//   cells/<v>/<suite>/<id>[.verify].js   the same as one script (Hermes, XS)
//   cells/<base|aa|data|frozen>/cjs/readSignal-64[.verify].js
//                           the library as CommonJS: base is esbuild's output
//                           (exports are getters over getters), data assigns
//                           plain properties, frozen also freezes them,
//                           entry is the release form of perf/update-cjs
//   manifest.json           commit, esbuild version, variants, plan
//
//   node bench/interp/build.mjs
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { variants } from "./variants.mjs";

const here = import.meta.dirname;
const root = path.resolve(here, "../..");
const out = path.join(root, ".cache/interp");
const esbuild = createRequire(import.meta.url)("esbuild");
const plan = JSON.parse(readFileSync(path.join(here, "plan.json"), "utf8"));
const posix = (p) => p.replaceAll("\\", "/");
const common = {
  bundle: true,
  platform: "neutral",
  logLevel: "warning",
  define: { __STATS__: "false", __DEV__: "false" },
};

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// Variant bundles: the public API plus what the custom scenarios call.
const adapter = (src) => `import * as quant from ${JSON.stringify(posix(path.join(src, "index.ts")))};
export const name = "quant";
export const { batch, computed, dispose, effect, set, signal, readSignal, compute, peek, read, update, untracked } = quant;
`;
const sources = Object.fromEntries(
  readdirSync(path.join(root, "src")).map((f) => [f, readFileSync(path.join(root, "src", f), "utf8")]));
for (const [name, edits] of Object.entries(variants)) {
  const dir = path.join(out, "variants", name);
  const src = path.join(dir, "src");
  mkdirSync(src, { recursive: true });
  const files = { ...sources };
  for (const edit of edits) edit(files);
  for (const [f, text] of Object.entries(files)) writeFileSync(path.join(src, f), text);
  await esbuild.build({
    ...common,
    stdin: { contents: adapter(src), resolveDir: dir, loader: "js" },
    format: "esm",
    minify: true,
    target: "es2022",
    outfile: path.join(dir, "index.mjs"),
  });
}
mkdirSync(path.join(out, "variants/aa"), { recursive: true });
cpSync(path.join(out, "variants/base/index.mjs"), path.join(out, "variants/aa/index.mjs"));

// Harness.
await esbuild.build({
  ...common,
  stdin: {
    contents: `
import { scenarios } from ${JSON.stringify(posix(path.join(root, "bench/scenarios.mjs")))};
import { scenarios as mechanisms } from ${JSON.stringify(posix(path.join(root, "bench/mechanisms.mjs")))};
import { custom } from ${JSON.stringify(posix(path.join(here, "custom.mjs")))};
import { measure } from ${JSON.stringify(posix(path.join(here, "shell.mjs")))};
const suites = { scenarios, mechanisms, custom };
export function run(api, suite, id, verify) {
  const scenario = suites[suite].find((s) => s.id === id);
  if (scenario === undefined) throw new Error("unknown scenario " + suite + "/" + id);
  measure(api, suite, scenario, verify);
}`,
    resolveDir: here,
    loader: "js",
  },
  format: "esm",
  target: "es2022",
  outfile: path.join(out, "harness.mjs"),
});

// Module and script cells.
let cells = 0;
for (const [key, list] of Object.entries(plan.cells)) {
  const [suite, id] = key.split("/");
  if (suite === "cjs") continue;
  for (const variant of ["base", "aa", ...list]) {
    const dir = path.join(out, "cells", variant, suite);
    mkdirSync(dir, { recursive: true });
    for (const verify of [false, true]) {
      const stem = path.join(dir, id + (verify ? ".verify" : ""));
      writeFileSync(`${stem}.mjs`,
        `import * as api from "../../../variants/${variant}/index.mjs";\n` +
        `import { run } from "../../../harness.mjs";\n` +
        `run(api, ${JSON.stringify(suite)}, ${JSON.stringify(id)}, ${verify});\n`);
      await esbuild.build({ ...common, entryPoints: [`${stem}.mjs`], format: "iife", target: "es2017", outfile: `${stem}.js` });
      cells++;
    }
  }
}

// CommonJS export cells.
const library = { ...common, entryPoints: [path.join(root, "src/index.ts")], target: "es2022", minify: true, write: false };
const getter = (await esbuild.build({ ...library, format: "cjs" })).outputFiles[0].text;
const esm = (await esbuild.build({ ...library, format: "esm" })).outputFiles[0].text;
const exportList = esm.match(/export\{([^}]*)\};?\s*$/);
if (!exportList) throw new Error("no export list in the ESM build");
const assigns = exportList[1].split(",").map((pair) => {
  const [local, , exported = local] = pair.trim().split(/\s+/);
  return `exports.${exported}=${local};`;
}).join("");
const data = `"use strict";${esm.slice(0, exportList.index)}Object.defineProperty(exports,"__esModule",{value:!0});${assigns}`;
const frozen = `${data}Object.freeze(exports);`;
// The release form of perf/update-cjs (scripts/build.mjs there): esbuild
// compiles an entry generated from the ESM export list.
const exported = exportList[1].split(",").map((pair) => {
  const [local, , name = local] = pair.trim().split(/\s+/);
  return name;
});
const entry = (await esbuild.build({
  ...library,
  entryPoints: undefined,
  stdin: {
    contents: [
      `"use strict";`,
      `import { ${exported.join(", ")} } from ${JSON.stringify(posix(path.join(root, "src/index.ts")))};`,
      `Object.defineProperty(exports, "__esModule", { "value": true });`,
      ...exported.map((name) => `exports[${JSON.stringify(name)}] = ${name};`),
    ].join("\n"),
    resolveDir: root,
    loader: "ts",
    sourcefile: "cjs-exports.ts",
  },
  format: "cjs",
})).outputFiles[0].text;
const shell = readFileSync(path.join(here, "shell.mjs"), "utf8").replace("export function measure", "function measure");
const scenario = (verify) => `
var scenario = { id: "readSignal-64", setup: function () {
  var s = (0, q.signal)(1);
  var c = (0, q.computed)(function () { var t = 0; for (var i = 0; i < 64; i++) t += (0, q.readSignal)(s); return t; });
  return function (i) { (0, q.set)(s, i); return (0, q.compute)(c); };
} };
measure({ name: "quant" }, "cjs", scenario, ${verify});`;
for (const [variant, code] of [["base", getter], ["aa", getter], ["data", data], ["frozen", frozen], ["entry", entry]]) {
  const dir = path.join(out, "cells", variant, "cjs");
  mkdirSync(dir, { recursive: true });
  for (const verify of [false, true]) {
    writeFileSync(path.join(dir, `readSignal-64${verify ? ".verify" : ""}.js`),
      `(function () {\nvar __m = { exports: {} };\n(function (module, exports) {\n${code}\n})(__m, __m.exports);\n` +
      `var q = __m.exports;\n${shell}\n${scenario(verify)}\n})();\n`);
    cells++;
  }
}

let commit = null;
try {
  commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
} catch {
  /* not a checkout */
}
writeFileSync(path.join(out, "manifest.json"), JSON.stringify({
  commit, esbuild: esbuild.version, variants: ["aa", ...Object.keys(variants), "data", "frozen", "entry"], cells: plan.cells,
}, null, 2) + "\n");
console.log(`interp: ${Object.keys(variants).length + 1} variants, ${cells} cell files in ${posix(path.relative(root, out))}`);
