// One H7 cell in one fresh process. Prints one JSON line.
//
//   node bench/h7/worker.mjs <bundle-dir> <d> <case> <q> [--verify] [--effect]
//
// d      signals each computed reads, all of them, in order
// case   change-first | change-middle | change-last | revert
// q      payload: iterations of a fixed integer mix after the reads
//
// K = max(1, floor(4096 / d)) independent lanes: a computed over its own d
// signals. One batch writes every lane (mutation), then reads every lane
// (demand); each phase is timed once per batch, so a timer pair is spread
// over at least 4096 signal reads, and every d has the same 4096 signals. A change writes s[p] := t; a revert writes
// s[p] := t then s[p] := 0, so the value read is unchanged.
//
// --verify runs a counting build for 64 steps and reports getter calls and
// validation edges per lane and step, with a checksum of every result.
// --effect holds each computed with a public effect instead of `hold`; a
// revert's two writes then go in one batch, as an effect sees each flush.
import path from "node:path";
import { pathToFileURL } from "node:url";

const [dir, dArg, kase, qArg] = process.argv.slice(2);
const d = Number(dArg);
const q = Number(qArg);
const verify = process.argv.includes("--verify");
const viaEffect = process.argv.includes("--effect");
const api = await import(pathToFileURL(path.join(path.resolve(dir), "index.mjs")).href);
const K = Math.max(1, Math.floor(4096 / d));
const p = kase === "change-first" ? 0 : kase === "change-middle" ? d >> 1 : kase === "change-last" ? d - 1 : 0;
const revert = kase === "revert";
if (!["change-first", "change-middle", "change-last", "revert"].includes(kase)) throw new Error(kase);

function work(x, n) {
  for (let k = 0; k < n; k++) x = (Math.imul(x ^ (x >>> 15), 0x2c1b3c6d) + k) | 0;
  return x;
}

let calls = 0;
const { signal, computed, readSignal, compute, set, hold, effect, batch } = api;
const lanes = [];
let sinkEffects = 0;
for (let l = 0; l < K; l++) {
  const sig = Array.from({ length: d }, () => signal(0));
  const c = computed(() => {
    calls++;
    let acc = l;
    for (let i = 0; i < d; i++) acc = (Math.imul(acc, 31) + readSignal(sig[i])) | 0;
    return work(acc, q);
  });
  if (viaEffect) effect(() => void (sinkEffects ^= compute(c)));
  else hold(c);
  compute(c);
  lanes.push({ s: sig[p], c });
}

let t = 0;
function mutate() {
  t++;
  if (revert) {
    for (let l = 0; l < K; l++) {
      const s = lanes[l].s;
      if (viaEffect) batch(() => (set(s, t), set(s, 0)));
      else set(s, t), set(s, 0);
    }
  } else {
    for (let l = 0; l < K; l++) set(lanes[l].s, t);
  }
}
let sink = 0;
function demand() {
  for (let l = 0; l < K; l++) sink = (sink + compute(lanes[l].c)) | 0;
}

if (verify) {
  for (let i = 0; i < 8; i++) mutate(), demand();
  const calls0 = calls;
  const edges0 = api.counters().edges;
  let checksum = 7;
  const steps = 64;
  for (let i = 0; i < steps; i++) {
    mutate();
    for (let l = 0; l < K; l++) checksum = (Math.imul(checksum, 31) + compute(lanes[l].c)) | 0;
  }
  console.log(JSON.stringify({
    runtime: api.name, d, kase, q, K, effect: viaEffect, checksum,
    callsPerLaneStep: (calls - calls0) / (steps * K),
    edgesPerLaneStep: (api.counters().edges - edges0) / (steps * K),
  }));
  process.exit(0);
}

const now = process.hrtime.bigint;
const median = (a) => {
  const s = a.slice().sort((x, y) => x - y);
  return s[s.length >> 1];
};
const quart = (a, f) => {
  const s = a.slice().sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(s.length * f))];
};

// Timer pair overhead, subtracted from each phase.
const empty = [];
for (let i = 0; i < 2000; i++) {
  const a = now();
  const b = now();
  empty.push(Number(b - a));
}
const timer = median(empty);

const warmEnd = performance.now() + 150;
while (performance.now() < warmEnd) mutate(), demand();

// Payload alone, per call: G's computation part on this runner, after the
// warm-up, over at least 64 calls per timer pair.
const reps = Math.max(K, 64);
const payload = [];
for (let i = 0; i < 400; i++) {
  const a = now();
  for (let l = 0; l < reps; l++) sink ^= work(l + i, q);
  payload.push(Math.max(0, Number(now() - a) - timer) / reps);
}

const mut = [];
const dem = [];
const sampleEnd = performance.now() + 300;
while (performance.now() < sampleEnd || mut.length < 50) {
  const a = now();
  mutate();
  const b = now();
  demand();
  const c = now();
  mut.push(Math.max(0, Number(b - a) - timer) / K);
  dem.push(Math.max(0, Number(c - b) - timer) / K);
}
const e2e = mut.map((m, i) => m + dem[i]);
console.log(JSON.stringify({
  runtime: api.name, d, kase, q, K, batches: mut.length, timerNs: timer,
  payloadNs: median(payload),
  mutationNs: median(mut), demandNs: median(dem), e2eNs: median(e2e),
  e2eQ1: quart(e2e, 0.25), e2eQ3: quart(e2e, 0.75),
  sink: (sink ^ sinkEffects) & 1,
}));
