// One measurement: one runtime, one scenario, one fresh process.
//
//   node --expose-gc bench/worker.mjs <bundle-dir> <scenario-id> [--verify] [--suite <name>] [--no-gc] [--gc]
//
// Prints one JSON line. --verify hashes full numeric results and observable
// callback work over at least 512 steps (longer for wide source cycles).
// --no-gc skips the full collection before sampling (the graph stays where
// allocation put it, usually new space); --gc reports the collections that
// ran while sampling and the heap by space when sampling started.
import path from "node:path";
import v8 from "node:v8";
import { pathToFileURL } from "node:url";
import { suiteOf } from "./suites.mjs";
import { fold, TIMING, verifyScenario } from "./protocol.mjs";

const [dir, id] = process.argv.slice(2);
const { scenarios } = suiteOf(process.argv);
const verify = process.argv.includes("--verify");
const noGc = process.argv.includes("--no-gc");
const gcReport = process.argv.includes("--gc");
const api = await import(pathToFileURL(path.join(path.resolve(dir), "index.mjs")).href);
const scenario = scenarios.find((s) => s.id === id);
if (scenario === undefined) throw new Error(`unknown scenario ${id}`);

if (verify) {
  console.log(JSON.stringify({ id, runtime: api.name, ...verifyScenario(scenario, api) }));
  process.exit(0);
}

const step = scenario.setup(api);
let checksum = 7;
for (let i = 1; i <= 64; i++) {
  const value = step(i);
  if (!Number.isFinite(Number(value))) throw new Error(`${id}: non-finite result at step ${i}: ${value}`);
  checksum = fold(checksum, value);
}

let sink = 0;
let i = 65;
const now = () => process.hrtime.bigint();
// Warm-up budget, not a guarantee about a particular engine's JIT tier.
const warmupStart = now();
for (; now() - warmupStart < BigInt(TIMING.warmupMs * 1e6) || i < TIMING.warmupSteps + 65; ) {
  for (let k = 0; k < 64; k++) sink = fold(sink, step(i++));
}
const warmup = { steps: i - 65, elapsedNs: Number(now() - warmupStart) };
// Calibrate a batch to ~10 ms.
let batch = 1;
for (;;) {
  const t = now();
  for (let k = 0; k < batch; k++) sink = fold(sink, step(i++));
  if (now() - t > BigInt(TIMING.targetBatchMs * 1e6) || batch >= 1 << 24) break;
  batch *= 2;
}
if (!noGc) globalThis.gc?.();
let heap;
let profiler;
if (gcReport) {
  const used = (name) => v8.getHeapSpaceStatistics().find((s) => s.space_name === name)?.space_used_size ?? 0;
  heap = { heapUsed: process.memoryUsage().heapUsed, newSpace: used("new_space"), oldSpace: used("old_space") };
  profiler = new v8.GCProfiler();
  profiler.start();
}
const samples = [];
for (let s = 0; s < TIMING.batches; s++) {
  const t = now();
  for (let k = 0; k < batch; k++) sink = fold(sink, step(i++));
  samples.push(Number(now() - t) / batch);
}
let gc;
if (profiler !== undefined) {
  const events = profiler.stop().statistics;
  gc = { events: events.length, costUs: events.reduce((a, e) => a + e.cost, 0), types: {} };
  for (const e of events) gc.types[e.gcType] = (gc.types[e.gcType] ?? 0) + 1;
}
const sorted = [...samples].sort((a, b) => a - b);
console.log(
  JSON.stringify({
    id,
    runtime: api.name,
    checksum,
    nsPerStep: sorted[10],
    q1: sorted[5],
    q3: sorted[15],
    batch,
    samples,
    warmup,
    steps: TIMING.batches * batch,
    elapsedNs: samples.reduce((a, ns) => a + ns * batch, 0),
    sink: sink & 1,
    ...(gcReport ? { heap, gc } : {}),
  }),
);
