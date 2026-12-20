// Release build: dist/index.js (ESM), dist/index.cjs (CJS), both with
// source maps, declarations for each format, research counters and
// development diagnostics compiled out; and the development build,
// dist/index.development.{js,cjs}, which diagnoses the C1 precondition
// (contract) and is chosen by bundlers through the "development" condition.
//
//   node scripts/build.mjs
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { graphFields } from "./graph-fields.mjs";

const root = path.resolve(import.meta.dirname, "..");
const dist = path.join(root, "dist");
const require = createRequire(path.join(root, "package.json"));

const esbuild = require("esbuild");
const tsc = require.resolve("typescript/bin/tsc");
const { shapes, fields } = graphFields(root);

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

const { version } = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const common = {
  entryPoints: [path.join(root, "src/index.ts")],
  bundle: true,
  platform: "neutral",
  target: "es2022",
  define: { __STATS__: "false", __DEV__: "false" },
  // Full minification (exported names are never mangled); the source maps
  // restore names in traces and profiles.
  minify: true,
  sourcemap: true,
  legalComments: "none",
  banner: { js: `/* reflex-quant ${version} | MIT */` },
  logLevel: "warning",
};
// Only the Node/Edge schema is private. esbuild applies this by name across
// the bundle, so graphFields also checks the source for collisions.
const mangleProps = new RegExp(`^(?:${fields.map((field) => field.replace(/[$]/g, "\\$&")).join("|")})$`);
const esm = await esbuild.build({ ...common, mangleProps, mangleCache: {}, metafile: true, format: "esm", outfile: path.join(dist, "index.js") });
// CommonJS: each export is a data property of `exports`, assigned once.
// esbuild's CJS form of an ESM entry makes each export a getter that calls a
// second getter, so every `q.x` of a CommonJS consumer pays two calls
// (research/LOG.md, "Interpreter levers"). No export of Quant is ever
// reassigned, so a live binding has nothing to follow. The entry is
// generated from the ESM build's export list: the two formats cannot drift.
// Its keys are quoted because mangleProps leaves quoted names alone, and
// `value` (like any export name) could be a graph field.
const exported = Object.values(esm.metafile.outputs).find((output) => output.entryPoint)?.exports;
if (!exported?.length) throw new Error("no export list in the ESM build");
const cjsEntry = {
  entryPoints: undefined,
  stdin: {
    contents: [
      `"use strict";`,
      `import { ${exported.join(", ")} } from "./src/index";`,
      `Object.defineProperty(exports, "__esModule", { "value": true });`,
      ...exported.map((name) => `exports[${JSON.stringify(name)}] = ${name};`),
    ].join("\n"),
    resolveDir: root,
    loader: "ts",
    sourcefile: "cjs-exports.ts",
  },
};
const cjs = await esbuild.build({ ...common, ...cjsEntry, mangleProps, mangleCache: esm.mangleCache, format: "cjs", outfile: path.join(dist, "index.cjs") });
const mangled = fields.map((field) => esm.mangleCache[field]);
if (mangled.some((name) => typeof name !== "string" || name.length !== 1) || new Set(mangled).size !== fields.length ||
    fields.some((field) => cjs.mangleCache[field] !== esm.mangleCache[field])) {
  throw new Error("property mangling: expected one unique character per field, shared by ESM and CJS");
}
// Development build: the same source with its diagnostics, names and layout
// kept for debugging; constants still folded, so each build sees one mask.
const development = { ...common, define: { __STATS__: "false", __DEV__: "true" }, minify: false, minifySyntax: true };
await esbuild.build({ ...development, format: "esm", outfile: path.join(dist, "index.development.js") });
await esbuild.build({ ...development, ...cjsEntry, format: "cjs", outfile: path.join(dist, "index.development.cjs") });
// Unminified twin, never published: the release check proves the minified
// build behaves exactly like it.
await esbuild.build({ ...common, minify: false, sourcemap: false, banner: {}, format: "esm", outfile: path.join(root, ".cache/release/plain.js") });
// Same syntax optimizations as the release, retaining names for inspection.
await esbuild.build({ ...common, minify: false, minifySyntax: true, sourcemap: false, banner: {}, format: "esm", outfile: path.join(root, ".cache/release/inspect.js") });
writeFileSync(path.join(root, ".cache/release/fields.json"), JSON.stringify({ shapes, mangled: esm.mangleCache }));

// Inline the two re-exported signatures so
// neither format needs to publish internal declarations.
execFileSync(process.execPath, [tsc, "-p", path.join(root, "tsconfig.build.json")], { stdio: "inherit" });
const types = path.join(dist, ".types");
let declaration = readFileSync(path.join(types, "index.d.ts"), "utf8");
for (const [name, module] of [["batch", "host"], ["untracked", "kernel"]]) {
  const source = readFileSync(path.join(types, `${module}.d.ts`), "utf8");
  const signature = source.match(new RegExp(`^export declare function ${name}[^\\n]+$`, "m"))?.[0];
  const reexport = `export { ${name} } from "./${module}";`;
  if (!signature || !declaration.includes(reexport)) throw new Error(`missing public declaration for ${name}`);
  declaration = declaration.replace(reexport, signature);
}
writeFileSync(path.join(dist, "index.d.ts"), declaration);
writeFileSync(path.join(dist, "index.d.cts"), declaration);
rmSync(types, { recursive: true, force: true });
console.log(`built reflex-quant ${version}: ${readdirSync(dist).sort().join(", ")}`);
