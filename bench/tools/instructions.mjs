// What one step costs without a clock: instructions, loads, stores and branches,
// counted by valgrind in optimized code. Two runs of one build agree to a
// fraction of a percent on any runner, so one more load in a hot path is
// visible here and lost in a timing.
//
//   node bench/tools/instructions.mjs --suite <name> --only <regexp> [--out <file.json>] <name>=<checkout> [...]
//
// The first checkout is the reference. Every one is built with the same adapter
// and takes the same number of steps. A process counts everything, so the cost
// of a step is the difference between two processes, one of which goes on for
// `steps` more. The engine runs on one thread with fixed seeds.
//
// It does not see waiting: dependent loads, store forwarding, a real cache. So
// it explains a timing and does not replace one.
import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { fold, option } from "../protocol.mjs";
import { suiteOf, suites } from "../suites.mjs";

const args = process.argv.slice(2);
const root = path.resolve(import.meta.dirname, "../..");

if (args[0] === "--drive") {
  await drive(args[1], args[2], args[3], Number(args[4]), Number(args[5]));
  process.exit(0);
}

/** One process: `warm` steps and then `steps` more. */
async function drive(file, suite, id, warm, steps) {
  const api = await import(pathToFileURL(file).href);
  const step = suites[suite].find((scenario) => scenario.id === id).setup(api);
  let sink = 0;
  const go = (from, to) => {
    for (let i = from; i < to; i++) sink = fold(sink, step(i));
  };
  const started = performance.now();
  // In blocks, so that the loop itself is optimized before it is counted.
  for (let i = 1; i <= warm; i += 100) go(i, i + 100);
  const elapsed = performance.now() - started;
  globalThis.gc?.();
  for (let i = warm + 1; i <= warm + steps; i += 100) go(i, i + 100);
  console.log(JSON.stringify({ sink, elapsed }));
}

const only = new RegExp(option(args, "--only", "."));
const out = option(args, "--out", null);
const refs = args.filter((arg) => /^[^-][^=]*=./.test(arg)).map((arg) => [arg.slice(0, arg.indexOf("=")), path.resolve(arg.slice(arg.indexOf("=") + 1))]);
if (refs.length === 0) throw new Error("usage: node bench/tools/instructions.mjs --suite <name> --only <regexp> <name>=<checkout> ...");

const run = promisify(execFile);
const ENGINE = ["--expose-gc", "--predictable", "--single-threaded", "--v8-pool-size=0", "--hash-seed=1", "--random-seed=1"];
const VALGRIND = ["--tool=cachegrind", "--cache-sim=yes", "--branch-sim=yes", "--cachegrind-out-file=/dev/null"];
const MEASURES = ["instructions", "loads", "stores", "branches", "mispredicted", "L1 misses"];

/** The kernel of a checkout behind the adapter of this one, minified as in the timed bundles. */
async function bundle(name, checkout) {
  const adapter = path.join(root, "bench/adapters/quant.mjs");
  const outfile = path.join(root, ".cache/instructions", name, "index.mjs");
  await createRequire(path.join(root, "package.json"))("esbuild").build({
    entryPoints: [adapter],
    bundle: true,
    format: "esm",
    platform: "neutral",
    minify: true,
    target: "es2022",
    define: { __STATS__: "false", __DEV__: "false" },
    plugins: [{
      name: "sources",
      setup(builder) {
        builder.onResolve({ filter: /^\.\.\/\.\.\/src\/index\.ts$/ }, () => ({ path: path.join(checkout, "src/index.ts") }));
      },
    }],
    outfile,
    logLevel: "warning",
  });
  return outfile;
}

const child = (file, suite, id, warm, steps) => [...ENGINE, import.meta.filename, "--drive", file, suite, id, String(warm), String(steps)];
const number = (text, pattern) => Number(pattern.exec(text)[1].replaceAll(",", ""));

async function count(file, suite, id, warm, steps) {
  const { stdout, stderr } = await run("valgrind", [...VALGRIND, process.execPath, ...child(file, suite, id, warm, steps)], { maxBuffer: 1 << 26 });
  const data = /D +refs: +[\d,]+ +\( *([\d,]+) rd +\+ +([\d,]+) wr\)/.exec(stderr);
  if (data === null) throw new Error(`${id}: no counts in what valgrind says:\n${stderr.slice(-2000)}`);
  return {
    sink: JSON.parse(stdout).sink,
    values: [
      number(stderr, /I +refs: +([\d,]+)/),
      ...data.slice(1).map((text) => Number(text.replaceAll(",", ""))),
      number(stderr, /Branches: +([\d,]+)/),
      number(stderr, /Mispredicts: +([\d,]+)/),
      number(stderr, /D1 +misses: +([\d,]+)/),
    ],
  };
}

const files = await Promise.all(refs.map(([name, checkout]) => bundle(name, checkout)));
const { name: suite, scenarios } = suiteOf(args);
const rows = scenarios.filter(({ id }) => only.test(id)).map(({ id }) => ({ id, of: refs.map(() => []) }));
if (rows.length === 0) {
  console.log(`No row of ${suite} matches ${only}.`);
  process.exit(0);
}

// The number of steps, from runs without valgrind: enough work for the optimizing compiler, and the same for all.
for (const row of rows) {
  for (row.warm = 2000; row.warm < 128_000; row.warm *= 4) {
    const { stdout } = await run(process.execPath, child(files[0], suite, row.id, row.warm, 0));
    if (JSON.parse(stdout).elapsed > 60) break;
  }
  row.steps = row.warm / 4;
}
const jobs = rows.flatMap((row) => files.flatMap((file, k) => [0, row.steps].map((steps, half) => async () => {
  row.of[k][half] = await count(file, suite, row.id, row.warm, steps);
})));
await Promise.all(Array.from({ length: availableParallelism() }, async () => {
  for (let job = jobs.shift(); job !== undefined; job = jobs.shift()) await job();
}));

const report = rows.map(({ id, warm, steps, of }) => {
  const step = of.map(([before, after]) => after.values.map((value, m) => (value - before.values[m]) / steps));
  if (new Set(of.map(([, after]) => after.sink)).size !== 1) throw new Error(`${id}: the builds disagree about the result`);
  return { id, warm, steps, step: Object.fromEntries(refs.map(([name], k) => [name, step[k]])) };
});
const round = (x) => (x >= 100 ? x.toFixed(0) : x.toFixed(1));
const names = refs.map(([name]) => name);
for (const [m, measure] of MEASURES.entries()) {
  console.log(`\n### ${measure} per step\n\n| row | ${names.join(" | ")} |\n| --- | ${names.map(() => "---:").join(" | ")} |`);
  for (const { id, step } of report) {
    const base = step[names[0]][m];
    console.log(`| ${id} | ${names.map((name, k) => (k === 0 ? round(base) : `${round(step[name][m])} (${(step[name][m] / base).toFixed(3)})`)).join(" | ")} |`);
  }
}
if (out !== null) {
  mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  writeFileSync(out, JSON.stringify({ suite, engine: process.version, flags: ENGINE, measures: MEASURES, rows: report }, null, 2) + "\n");
}
