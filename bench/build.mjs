// Builds one bench bundle per runtime into .cache/bench/<name>/index.mjs.
//
//   node bench/build.mjs [--main <checkout-directory>]
//
// quant         src/index.ts, counters compiled out, esbuild-minified
// quant-stats   the same with research counters (structure runs only)
// quant-readable  the quant bundle with original identifiers (shape traces)
// quant-main    optional main checkout, built with the same Quant adapter
// quant-main-readable  the same with original identifiers (profiles)
// reflex        the runtime's own production oracle bundle of <commit>
//               (scripts/build-baseline-oracle.mjs --production: inline
//               constants, minified like dist) behind bench/adapters/reflex.mjs
// alien         alien-signals 3.2.1, esbuild-minified
// alien-stats   alien with link counters (the lab's instrumentation)
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { bundler } from "./bundler.mjs";
import { sha256 } from "./protocol.mjs";

const root = path.resolve(import.meta.dirname, "..");
const out = path.join(root, ".cache/bench");
const args = process.argv.slice(2);
if (args.length !== 0 && (args.length !== 2 || args[0] !== "--main")) {
  throw new Error("usage: node bench/build.mjs [--main <checkout-directory>]");
}
const require = createRequire(path.join(root, "package.json"));
const esbuild = require("esbuild");
const alienEntry = require.resolve("alien-signals");
const alienEsm = path.join(alienEntry.slice(0, alienEntry.lastIndexOf(path.sep + "alien-signals" + path.sep)), "alien-signals/esm");
const alienVersion = JSON.parse(readFileSync(path.join(alienEsm, "../package.json"), "utf8")).version;

// The other runtimes are bundled like Quant: what helps the engine helps them.
async function bundle(name, entry, { stats = false, alias = {}, readable = false, plugins = [], checkout = root } = {}) {
  const dir = path.join(out, name);
  mkdirSync(dir, { recursive: true });
  await (await bundler(checkout))({
    entryPoints: [entry],
    format: "esm",
    platform: "neutral",
    minifySyntax: true,
    minifyWhitespace: !readable,
    minifyIdentifiers: !readable,
    target: "es2022",
    define: { __STATS__: String(stats), __DEV__: "false" },
    alias,
    plugins,
    outfile: path.join(dir, "index.mjs"),
    logLevel: "warning",
  });
  return dir;
}

const manifest = {};
const quantAdapter = path.join(root, "bench/adapters/quant.mjs");
const revision = (cwd) => {
  try { return execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); }
  catch { return null; }
};
const dirty = (cwd, paths) => {
  try { return execFileSync("git", ["status", "--porcelain", "--", ...paths], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() !== ""; }
  catch { return null; }
};

await bundle("quant", quantAdapter);
// Same code, original identifiers: for V8 shape traces (bench/tools/shape.mjs).
await bundle("quant-readable", quantAdapter, { readable: true });
await bundle("quant-stats", path.join(root, "bench/adapters/quant-stats.mjs"), { stats: true });
manifest.quant = { source: "src", version: require("./package.json").version, commit: revision(root), dirty: dirty(root, ["src"]), minifier: `esbuild ${esbuild.version}` };
manifest.harness = { commit: revision(root), dirty: dirty(root, ["bench"]), files: Object.fromEntries(
  ["run.mjs", "worker.mjs", "protocol.mjs", "suites.mjs", "scenarios.mjs", "mechanisms.mjs", "scaling.mjs", "cost/scenarios.mjs", "cost/run.mjs", "cost/build.mjs", "tradeoffs.mjs", "alien-rs/scenarios.mjs", "alien-rs/run.mjs"]
    .map((file) => [file, sha256(readFileSync(path.join(root, "bench", file)))]),
) };

if (args.length !== 0) {
  const main = path.resolve(args[1]);
  const sources = {
    name: "quant-main-sources",
    setup(builder) {
      builder.onResolve({ filter: /^\.\.\/\.\.\/src\/index\.ts$/ }, ({ importer }) => {
        if (importer === quantAdapter) return { path: path.join(main, "src/index.ts") };
      });
    },
  };
  await bundle("quant-main", quantAdapter, { plugins: [sources], checkout: main });
  await bundle("quant-main-readable", quantAdapter, { readable: true, plugins: [sources], checkout: main });
  manifest.quant.commit = revision(root);
  manifest["quant-main"] = { commit: revision(main), version: JSON.parse(readFileSync(path.join(main, "package.json"), "utf8")).version, dirty: dirty(main, ["src"]), minifier: `esbuild ${esbuild.version}` };
}

// Frozen production oracle built from the Reflex baseline commit.
const reflexDir = path.join(out, "reflex");
mkdirSync(reflexDir, { recursive: true });
copyFileSync(path.join(root, "reference/reflex/baseline-runtime.mjs"), path.join(reflexDir, "runtime.mjs"));
copyFileSync(path.join(root, "bench/adapters/reflex.mjs"), path.join(reflexDir, "index.mjs"));
manifest.reflex = { commit: "bf718774a5bf9c15cda769712d226d9fc4d4da23", build: "frozen production oracle" };

await bundle("alien", path.join(root, "bench/adapters/alien.mjs"), { alias: { "alien-signals": path.join(alienEsm, "index.mjs") } });
manifest.alien = { version: alienVersion, minifier: `esbuild ${esbuild.version}` };

// alien-stats: the lab's link counters, applied to the same alien sources.
const instrumented = path.join(out, "alien-src");
mkdirSync(instrumented, { recursive: true });
let system = readFileSync(path.join(alienEsm, "system.mjs"), "utf8");
const edit = (find, replace) => {
  if (!system.includes(find)) throw new Error(`alien instrumentation anchor missing: ${find.slice(0, 50)}`);
  system = system.replace(find, replace);
};
edit("export function createReactiveSystem", "export const stats = { linksCreated: 0, linksReused: 0, linksUnlinked: 0 };\nexport function createReactiveSystem");
edit("if (prevDep !== undefined && prevDep.dep === dep) {\n            return;", "if (prevDep !== undefined && prevDep.dep === dep) {\n            stats.linksReused++;\n            return;");
edit("if (nextDep !== undefined && nextDep.dep === dep) {\n            nextDep.version", "if (nextDep !== undefined && nextDep.dep === dep) {\n            stats.linksReused++;\n            nextDep.version");
edit("const newLink = sub.depsTail", "stats.linksCreated++;\n        const newLink = sub.depsTail");
edit("function unlink(link, sub = link.sub) {", "function unlink(link, sub = link.sub) {\n        stats.linksUnlinked++;");
writeFileSync(path.join(instrumented, "system.mjs"), system);
writeFileSync(
  path.join(instrumented, "index.mjs"),
  readFileSync(path.join(alienEsm, "index.mjs"), "utf8") + "\nexport { stats } from './system.mjs';\n",
);
writeFileSync(path.join(instrumented, "adapter.mjs"), readFileSync(path.join(root, "bench/adapters/alien.mjs"), "utf8") + 'export { stats } from "alien-signals";\n');
await bundle("alien-stats", path.join(instrumented, "adapter.mjs"), { alias: { "alien-signals": path.join(instrumented, "index.mjs") } });

for (const name of ["quant", "reflex", "alien", ...(manifest["quant-main"] ? ["quant-main"] : [])]) {
  manifest[name].files = Object.fromEntries((name === "reflex" ? ["index.mjs", "runtime.mjs"] : ["index.mjs"])
    .map((file) => [file, sha256(readFileSync(path.join(out, name, file)))]));
}
writeFileSync(path.join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`bench bundles: quant ${manifest.quant.version}${manifest["quant-main"] ? ", quant-main" : ""}, Reflex ${manifest.reflex.commit.slice(0, 7)}, alien-signals ${alienVersion}; hashes in .cache/bench/manifest.json`);
