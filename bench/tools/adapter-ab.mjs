// Compare the last wrapper-based suite with native operations, using today's
// exact runtime sources and dependencies for both. Only CI timings are results.
//
// node bench/tools/adapter-ab.mjs [--suite mechanisms|scenarios|scaling]
//   [--only <regex>] [--rounds 9] [--baseline <commit>] [--out <file>]
//   [--verify-only]
//
// The baseline provides benchmark code only, not an old runtime. Both variants
// run on this machine, in fresh processes, paired and alternated within each
// round. Keep this experiment separate from the production measurement path.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { arch, cpus, platform, release } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import * as esbuild from "esbuild";
import { suites } from "../suites.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  if (index < 0) return fallback;
  const value = args[index + 1];
  if (value === undefined || value.startsWith("--")) throw new Error(`missing value for ${name}`);
  return value;
};
const baselineRef = option("--baseline", "88a9f9fdbc1e0473f3f8880e912664188b2c56a7");
const suite = option("--suite", "mechanisms");
if (!["mechanisms", "scenarios", "scaling"].includes(suite)) throw new Error(`unsupported A/B suite: ${suite}`);
const rounds = Number(option("--rounds", "9"));
if (!Number.isSafeInteger(rounds) || rounds < 1) throw new Error("--rounds must be a positive integer");
const only = new RegExp(option("--only", "."));
const outFile = option("--out", path.join(root, ".cache/adapter-ab/results.json"));
if (!outFile.endsWith(".json")) throw new Error("--out must end in .json");

const git = (...values) => execFileSync("git", values, { cwd: root, encoding: "utf8" });
const baseline = git("rev-parse", "--verify", `${baselineRef}^{commit}`).trim();
const commit = git("rev-parse", "HEAD").trim();
const legacyRoot = path.join(root, ".cache/adapter-ab", baseline);
const legacyBench = path.join(legacyRoot, "bench");
const legacyBundles = path.join(legacyRoot, "bundles");
const legacyFiles = [
  "bench/worker.mjs", "bench/suites.mjs", "bench/mechanisms.mjs", "bench/scenarios.mjs",
  "bench/scaling.mjs", "bench/tradeoffs.mjs", "bench/cost/scenarios.mjs",
  "bench/adapters/quant.mjs", "bench/adapters/reflex.mjs", "bench/adapters/alien.mjs",
];
for (const file of legacyFiles) {
  const target = path.join(legacyRoot, file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, git("show", `${baseline}:${file}`));
}

// This also builds the raw bundles from the current tree. The legacy adapter
// below resolves Quant's source to the very same tree, not to `baseline`.
execFileSync(process.execPath, [path.join(root, "bench/build.mjs")], { cwd: root, stdio: "inherit" });
const manifest = JSON.parse(readFileSync(path.join(root, ".cache/bench/manifest.json"), "utf8"));
const require = createRequire(path.join(root, "package.json"));
const alienEntry = require.resolve("alien-signals");
const alienEsm = path.join(alienEntry.slice(0, alienEntry.lastIndexOf(path.sep + "alien-signals" + path.sep)), "alien-signals/esm/index.mjs");
const sourceRedirect = {
  name: "current-quant-source",
  setup(build) {
    // Legacy adapters predate callable handles: their src/index.ts is today's core.
    build.onResolve({ filter: /^\.\.\/\.\.\/src\/index\.ts$/ }, () => ({ path: path.join(root, "src/core.ts") }));
  },
};
async function bundleLegacy(name, extra) {
  const dir = path.join(legacyBundles, name);
  mkdirSync(dir, { recursive: true });
  await esbuild.build({
    entryPoints: [path.join(legacyBench, `adapters/${name}.mjs`)],
    bundle: true, format: "esm", platform: "neutral", target: "es2022",
    minifySyntax: true, minifyWhitespace: true, minifyIdentifiers: true,
    define: { __STATS__: "false", __DEV__: "false" },
    outfile: path.join(dir, "index.mjs"), logLevel: "warning", ...extra,
  });
}
await bundleLegacy("quant", { plugins: [sourceRedirect] });
await bundleLegacy("alien", { alias: { "alien-signals": alienEsm } });
mkdirSync(path.join(legacyBundles, "reflex"), { recursive: true });
copyFileSync(path.join(legacyBench, "adapters/reflex.mjs"), path.join(legacyBundles, "reflex/index.mjs"));
copyFileSync(path.join(root, "reference/reflex/baseline-runtime.mjs"), path.join(legacyBundles, "reflex/runtime.mjs"));

const legacySuites = (await import(pathToFileURL(path.join(legacyBench, "suites.mjs")).href)).suites;
const selected = suites[suite].filter((s) => only.test(s.id));
if (selected.length === 0) throw new Error(`no workloads selected in ${suite}`);
for (const scenario of selected) {
  const legacy = legacySuites[suite].find((s) => s.id === scenario.id);
  if (!legacy || legacy.group !== scenario.group || legacy.note !== scenario.note) {
    throw new Error(`baseline scenario metadata changed: ${scenario.id}`);
  }
}
const runtimes = ["quant", "reflex", "alien"];
const worker = (variant, runtime, id, verify = false) => {
  const file = variant === "wrapper" ? path.join(legacyBench, "worker.mjs") : path.join(root, "bench/worker.mjs");
  const dir = path.join(variant === "wrapper" ? legacyBundles : path.join(root, ".cache/bench"), runtime);
  const output = execFileSync(process.execPath, ["--expose-gc", file, dir, id, "--suite", suite, ...(verify ? ["--verify"] : [])], {
    cwd: root, encoding: "utf8", timeout: 120_000,
  });
  return JSON.parse(output.trim().split("\n").pop());
};

for (const { id } of selected) {
  const checksums = [];
  for (const runtime of runtimes) {
    for (const variant of ["wrapper", "raw"]) checksums.push(`${runtime}/${variant}=${worker(variant, runtime, id, true).checksum}`);
  }
  if (new Set(checksums.map((value) => value.split("=")[1])).size !== 1) throw new Error(`${id}: checksum mismatch: ${checksums.join(" ")}`);
}
console.log(`${selected.length} ${suite} scenarios verified across both APIs and all three runtimes`);
if (args.includes("--verify-only")) process.exit(0);

let seed = 0x2545f491;
const random = () => ((seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0) / 2 ** 32);
const shuffle = (list) => {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
};
const samples = Object.fromEntries(selected.map(({ id }) => [id, Object.fromEntries(runtimes.map((runtime) => [runtime, { wrapper: [], raw: [] }]))]));
for (let round = 0; round < rounds; round++) {
  const pairs = shuffle(selected.flatMap(({ id }) => runtimes.map((runtime) => ({ id, runtime }))));
  for (const { id, runtime } of pairs) {
    const variants = (round + runtimes.indexOf(runtime)) % 2 === 0 ? ["wrapper", "raw"] : ["raw", "wrapper"];
    for (const variant of variants) samples[id][runtime][variant].push(worker(variant, runtime, id).nsPerStep);
  }
  process.stderr.write(`round ${round + 1}/${rounds}\n`);
}
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const summarize = (values) => ({ median: median(values), min: Math.min(...values), max: Math.max(...values) });
const rows = selected.map(({ id }) => {
  const row = { id, runtimes: {} };
  for (const runtime of runtimes) {
    const { wrapper, raw } = samples[id][runtime];
    row.runtimes[runtime] = { wrapper, raw, ratio: summarize(wrapper.map((time, index) => time / raw[index])) };
  }
  row.quantVsAlien = Object.fromEntries(["wrapper", "raw"].map((variant) => [
    variant,
    summarize(samples[id].quant[variant].map((time, index) => time / samples[id].alien[variant][index])),
  ]));
  return row;
});
const env = {
  commit, baseline, suite, rounds, manifest,
  workingTree: git("status", "--porcelain", "--untracked-files=normal").trim(),
  node: process.version, v8: process.versions.v8, cpu: cpus()[0]?.model,
  cores: cpus().length, os: `${platform()} ${release()} ${arch()}`,
};
const f = (number) => number.toFixed(3);
const range = ({ median: m, min, max }) => `${f(m)} [${f(min)}, ${f(max)}]`;
const lines = [
  `Baseline benchmark ${baseline}; runtime sources and dependencies from ${commit}${env.workingTree ? " (working tree modified)" : ""}.`,
  `Node ${env.node} (V8 ${env.v8}), ${env.cpu} x${env.cores}, ${env.os}; ${rounds} rounds.`,
  "Each ratio is the median of paired round ratios [min, max]. Times are ns per step. These are whole-program differences, not isolated call costs.",
  "", "| scenario | runtime | wrapper ns/step | raw ns/step | wrapper / raw |", "| --- | --- | ---: | ---: | ---: |",
  ...rows.flatMap((row) => runtimes.map((runtime) => {
    const result = row.runtimes[runtime];
    return `| ${row.id} | ${runtime} | ${f(median(result.wrapper))} | ${f(median(result.raw))} | ${range(result.ratio)} |`;
  })),
  "", "| scenario | Quant / Alien, wrapper | Quant / Alien, raw |", "| --- | ---: | ---: |",
  ...rows.map((row) => `| ${row.id} | ${range(row.quantVsAlien.wrapper)} | ${range(row.quantVsAlien.raw)} |`), "",
];
mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
writeFileSync(outFile, JSON.stringify({ env, rows }, null, 2) + "\n");
writeFileSync(outFile.replace(/\.json$/, ".md"), lines.join("\n"));
console.log(lines.join("\n"));
