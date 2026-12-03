// Structural counters for causal STALE retract (research/causal-stale).
// Bundles src (this branch) and a reference copy with __STATS__ on, runs
// shapes, prints kernel counters per scenario. No timing.
//   node research/causal-stale-probe.mjs <reference-src-dir>
import { build } from "esbuild";
import path from "node:path";
import { pathToFileURL } from "node:url";
import os from "node:os";
import fs from "node:fs";

const root = path.resolve(import.meta.dirname, "..");
const ref = process.argv[2];
const out = fs.mkdtempSync(path.join(os.tmpdir(), "cs-probe-"));
async function load(name, dir) {
  // Stats live in instrumentation.ts: export them beside the public API.
  const statsFile = path.join(out, `${name}-stats.mjs`);
  await build({
    stdin: { contents: `export * from "./index"; export { stats } from "./instrumentation";`, resolveDir: dir, loader: "ts" },
    bundle: true, format: "esm", platform: "node",
    define: { __DEV__: "false", __STATS__: "true" }, outfile: statsFile, logLevel: "warning",
  });
  return import(pathToFileURL(statsFile).href);
}

const kernels = { main: await load("main", ref), branch: await load("branch", path.join(root, "src")) };
const keys = ["marks", "checks", "runs", "firstCauses", "ambiguous", "retractVisits", "retracts", "blockedActive", "blockedDebt", "blockedAmbiguous", "retractDepth"];

function measure(api, scenario) {
  const { stats } = api;
  const setup = scenario(api);
  for (const k of Object.keys(stats)) stats[k] = 0;
  setup();
  return Object.fromEntries(keys.filter((k) => k in stats).map((k) => [k, stats[k]]));
}

// A -> B -> C_1..C_K; each C_i reads d-1 settled signals, then B (B last:
// worst cause position for verify). B keeps its value (cutoff); a fraction
// of the C_i is demanded afterwards.
const fanout = (K, d, demanded) => ({ signal, computed, get, set }) => {
  const a = signal(0);
  const b = computed(() => get(a) * 0);
  const pads = Array.from({ length: d - 1 }, () => signal(1));
  const cs = Array.from({ length: K }, () => computed(() => { let x = 0; for (const p of pads) x += get(p); return x + get(b); }));
  for (const c of cs) get(c);
  let v = 0;
  return () => {
    for (let round = 0; round < 10; round++) {
      set(a, ++v);
      for (let i = 0; i < Math.round(K * demanded); i++) get(cs[i]);
    }
  };
};
// Diamonds: A -> {L, R} -> J -> tail; L and R cut off.
const diamond = (width) => ({ signal, computed, get, set }) => {
  const a = signal(0);
  const mids = Array.from({ length: width }, () => computed(() => get(a) * 0));
  const join = computed(() => mids.reduce((x, m) => x + get(m), 0));
  const tail = computed(() => get(join));
  get(tail);
  let v = 0;
  return () => { for (let r = 0; r < 10; r++) { set(a, ++v); get(mids[0]); get(tail); } };
};

const scenarios = {
  "fanout K=64 d=16 δ=1/64": fanout(64, 16, 1 / 64),
  "fanout K=64 d=16 δ=1/2": fanout(64, 16, 1 / 2),
  "fanout K=64 d=16 δ=1": fanout(64, 16, 1),
  "fanout K=1024 d=1 δ=1/1024": fanout(1024, 1, 1 / 1024),
  "diamond width=2": diamond(2),
  "diamond width=8": diamond(8),
};
for (const [name, scenario] of Object.entries(scenarios)) {
  console.log(name);
  for (const [k, api] of Object.entries(kernels)) console.log("  " + k.padEnd(7), JSON.stringify(measure(api, scenario)));
}
fs.rmSync(out, { recursive: true, force: true });
