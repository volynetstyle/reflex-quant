// Paired timing of this kernel against another one, with an A/A copy of this
// kernel in the same rounds: every row carries its own noise, from the same
// machine and the same minutes. Worker, scenarios and policy are the
// benchmark's (bench/worker.mjs, bench/protocol.mjs); one process at a time.
//
//   node research/causal-frontier-timing.mjs --main <checkout> [--suites topologies,scaling]
//     [--only regex] [--rounds 9] [--seed n] [--rest 0] [--node <binary>] [--out file.json]
//   node research/causal-frontier-timing.mjs --judge a.json [b.json ...]
//
// --rest sleeps that share of each process's time after it, to stay light on
// a machine that somebody is using. Results are saved after every round.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import path from "node:path";
import { suites } from "../bench/suites.mjs";
import { assertEquivalent, integer, median, option, pairedRatio, randomOf, roundOrder, shuffle } from "../bench/protocol.mjs";

const root = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);

// Preregistered in CAUSAL-FRONTIER.md, section 8.
const TARGETS = ["topo.kd.cutoff-k2", "topo.kd.cutoff-k16"];
const CONTROLS = ["topo.diamonds-256", "topo.viewport-resize", "topo.clock-frame", "topo.store-selectors", "topo.kd.cutoff-k1", "topo.kd.cutoff-k4096"];

const geomean = (xs) => Math.exp(xs.reduce((a, x) => a + Math.log(x), 0) / xs.length);
const ns = (x) => (x >= 1e6 ? `${(x / 1e6).toFixed(2)} ms` : x >= 1e3 ? `${(x / 1e3).toFixed(2)} µs` : `${x.toFixed(1)} ns`);
const show = (r) => `${r.median.toFixed(3)}${r.ci95 ? ` [${r.ci95.map((x) => x.toFixed(3)).join(", ")}]` : ""}`;

function table({ env, times }) {
  const rows = Object.entries(times).map(([id, t]) => ({
    id, here: median(t.quant), main: median(t["quant-main"]),
    ratio: pairedRatio(t.quant, t["quant-main"]), same: pairedRatio(t.quant, t["quant-same"]),
  }));
  const spread = rows.map((r) => r.same.median);
  const low = Math.min(...spread);
  const high = Math.max(...spread);
  const verdict = (r) => {
    if (TARGETS.includes(r.id)) return r.ratio.median < 0.1 ? "target met" : "TARGET MISSED";
    const inside = r.ratio.median >= low && r.ratio.median <= high;
    // Outside the spread of all A/A rows, and with an interval that excludes 1.
    const moved = !inside && r.ratio.ci95 && (r.ratio.ci95[0] > 1 || r.ratio.ci95[1] < 1);
    const word = moved ? (r.ratio.median > 1 ? "slower" : "faster") : "";
    return CONTROLS.includes(r.id) ? `control ${inside ? "inside" : "OUTSIDE"} ${word}`.trim() : word;
  };
  const others = rows.filter((r) => !TARGETS.includes(r.id)).map((r) => r.ratio.median);
  return [
    `Node ${env.node}, ${env.cpu}; seed ${env.seed}, ${env.done} of ${env.rounds} rounds; ${env.here} against ${env.main}.`,
    "", "| scenario | main | here | here / main [95%] | A/A [95%] | |", "| --- | ---: | ---: | ---: | ---: | --- |",
    ...rows.map((r) => `| ${r.id} | ${ns(r.main)} | ${ns(r.here)} | ${show(r.ratio)} | ${show(r.same)} | ${verdict(r)} |`),
    "", `A/A spread over ${rows.length} rows: ${low.toFixed(3)} to ${high.toFixed(3)}, geomean ${geomean(spread).toFixed(3)}. Rows without the targets: geomean ${others.length ? geomean(others).toFixed(3) : "none"}.`, "",
  ].join("\n");
}

if (args[0] === "--judge") {
  for (const file of args.slice(1)) console.log(table(JSON.parse(readFileSync(file, "utf8"))));
  process.exit();
}

const main = path.resolve(option(args, "--main"));
const rounds = integer(option(args, "--rounds", 9), "--rounds");
const seed = integer(option(args, "--seed", 625341585), "--seed", 0, 0xffffffff);
const rest = Number(option(args, "--rest", 0));
const only = new RegExp(option(args, "--only", "."));
const node = option(args, "--node", process.execPath);
const out = path.resolve(option(args, "--out", path.join(root, ".cache/causal-frontier/timing.json")));

execFileSync(process.execPath, [path.join(root, "bench/build.mjs"), "--main", main], { cwd: root, stdio: "inherit" });
const bundles = path.join(root, ".cache/bench");
cpSync(path.join(bundles, "quant"), path.join(bundles, "quant-same"), { recursive: true });
const manifest = JSON.parse(readFileSync(path.join(bundles, "manifest.json"), "utf8"));

const names = ["quant", "quant-main", "quant-same"];
const selected = option(args, "--suites", "topologies").split(",")
  .flatMap((suite) => suites[suite].filter((s) => only.test(s.id)).map((s) => ({ id: s.id, suite })));
if (selected.length === 0) throw new Error("no workloads selected");

const pause = (ms) => ms > 0 && Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function worker(name, { id, suite }, extra = []) {
  const start = performance.now();
  const text = execFileSync(node, ["--expose-gc", path.join(root, "bench/worker.mjs"), path.join(bundles, name), id, "--suite", suite, ...extra], { cwd: root, encoding: "utf8", timeout: 180_000, maxBuffer: 1 << 26 });
  pause((performance.now() - start) * rest);
  return JSON.parse(text.trim().split("\n").pop());
}

// Results and callback work agree before anything is timed.
for (const s of selected) assertEquivalent(s.id, { quant: worker("quant", s, ["--verify"]), "quant-main": worker("quant-main", s, ["--verify"]) });
console.error(`${selected.length} scenarios verified`);

const random = randomOf(seed);
const bases = new Map(selected.map((s) => [s, shuffle(names, random)]));
const times = Object.fromEntries(selected.map((s) => [s.id, Object.fromEntries(names.map((name) => [name, []]))]));
const env = {
  node: execFileSync(node, ["-v"], { encoding: "utf8" }).trim(), cpu: cpus()[0]?.model.trim(), seed, rounds, done: 0,
  here: manifest.quant.commit?.slice(0, 7) + (manifest.quant.dirty ? " (modified)" : ""), main: manifest["quant-main"].commit?.slice(0, 7), run: process.env.GITHUB_RUN_ID ?? null,
};
mkdirSync(path.dirname(out), { recursive: true });
for (let round = 0; round < rounds; round++) {
  for (const s of shuffle(selected, random)) for (const name of roundOrder(bases.get(s), round)) times[s.id][name].push(worker(name, s).nsPerStep);
  env.done = round + 1;
  writeFileSync(out, JSON.stringify({ env, times }) + "\n");
  console.error(`round ${round + 1}/${rounds}`);
}
const report = table({ env, times });
writeFileSync(out.replace(/\.json$/, ".md"), report);
console.log(report);
