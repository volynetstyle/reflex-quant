// The price of 13 generation bits: a node restamps its d edges once per 4096
// of its commits (once per 2^29 on main). A p99 cannot show one step in 4096,
// so steps are folded by their phase and the slowest phase is named.
//
//   node research/causal-frontier-timing.mjs --main <checkout> ...   (builds the bundles)
//   node research/causal-frontier-tail.mjs [--node <binary>]
import { execFileSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { median, option, quantile } from "../bench/protocol.mjs";

const PERIOD = 4096;
const PERIODS = 21;
const root = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);

if (args[0] === "--one") {
  const api = await import(pathToFileURL(path.join(root, ".cache/bench", args[1], "index.mjs")).href);
  const d = Number(args[2]);
  const sources = Array.from({ length: d }, (_, i) => api.signal(i));
  const wide = api.computed(() => {
    let sum = 0;
    for (let i = 0; i < d; i++) sum += api.readSignal(sources[i]);
    return sum;
  });
  let sink = 0;
  let step = 0;
  // Every step commits `wide` once, so a step's phase is its commit's phase.
  const run = () => {
    api.set(sources[0], ++step);
    sink += api.compute(wide);
  };
  for (let i = 0; i < 4 * PERIOD; i++) run();
  globalThis.gc();

  const times = new Float64Array(PERIOD * PERIODS);
  for (let i = 0; i < times.length; i++) {
    const start = performance.now();
    run();
    times[i] = performance.now() - start;
  }
  const phases = Array.from({ length: PERIOD }, (_, p) => median(Array.from({ length: PERIODS }, (_, k) => times[k * PERIOD + p])));
  const slowest = phases.indexOf(Math.max(...phases));
  const rest = phases.toSpliced(slowest, 1);
  const ns = (ms) => Math.round(ms * 1e6);
  console.log(JSON.stringify({
    typical: ns(median(phases)), next: ns(Math.max(...rest)), slowest: ns(phases[slowest]),
    ...Object.fromEntries([0.99, 0.999, 0.9999].map((q) => [`p${q * 100}`, ns(quantile(times, q))])), max: ns(Math.max(...times)), sink: sink & 1,
  }));
  process.exit();
}

const node = option(args, "--node", process.execPath);
const one = (name, d) => JSON.parse(execFileSync(node, ["--expose-gc", import.meta.filename, "--one", name, String(d)], { encoding: "utf8" }));
console.log(`One commit of a computed with d signals, ns; ${PERIODS} periods of ${PERIOD} commits. A phase is the median of its ${PERIODS} commits.`);
console.log("\n| d | kernel | typical phase | slowest phase | next slowest | p99 | p99.9 | p99.99 | max |\n| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
for (const d of [8, 64, 1024, 8192]) {
  for (const name of ["quant-main", "quant"]) {
    const r = one(name, d);
    console.log(`| ${d} | ${name === "quant" ? "here" : "main"} | ${r.typical} | ${r.slowest} | ${r.next} | ${r.p99} | ${r["p99.9"]} | ${r["p99.99"]} | ${r.max} |`);
  }
}
