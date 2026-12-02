// One H7 phase-2 cell (computed-source frontier) in one fresh process.
// Prints one JSON line.
//
//   node bench/h7/worker-computed.mjs <bundle-dir> <d> <case> <q> [--qc n] [--verify] [--effect]
//
// Topology per lane: d signals s_i, d children c_i = s_i & 1 (no payload),
// one parent that reads every c_i in order and then runs payload q.
// --qc n gives every child a payload of n iterations (default 0).
// K = max(1, floor(4096 / d)) lanes, so every d has 4096 signals and 4096
// children.
//
// case
//   change-first|middle|last  s[p] := t; the parity flips, so c[p]'s output
//                             changes and the parent must run
//   cutoff                    s[p] := 2t at p = d-1; a causal change whose
//                             child output stays 0, so the parent must not run
//   revert                    s[p] := t; s[p] := 0 at p = d-1 (A→B→A)
//
// --verify runs counting builds and reports parent calls, child calls and
// validation edges per lane and step, and a checksum of every result.
// --effect holds each parent with a public effect instead of `hold`; a
// revert's two writes then go in one batch.
import path from "node:path";
import { pathToFileURL } from "node:url";

const [dir, dArg, kase, qArg] = process.argv.slice(2);
const d = Number(dArg);
const q = Number(qArg);
const verify = process.argv.includes("--verify");
const viaEffect = process.argv.includes("--effect");
const qcAt = process.argv.indexOf("--qc");
const qc = qcAt >= 0 ? Number(process.argv[qcAt + 1]) : 0;
const api = await import(pathToFileURL(path.join(path.resolve(dir), "index.mjs")).href);
const K = Math.max(1, Math.floor(4096 / d));
const CASES = ["change-first", "change-middle", "change-last", "cutoff", "revert"];
if (!CASES.includes(kase)) throw new Error(kase);
const p = kase === "change-first" ? 0 : kase === "change-middle" ? d >> 1 : d - 1;

function work(x, n) {
  for (let k = 0; k < n; k++) x = (Math.imul(x ^ (x >>> 15), 0x2c1b3c6d) + k) | 0;
  return x;
}

let parentCalls = 0;
let childCalls = 0;
let childSink = 0;
const { signal, computed, readSignal, compute, set, hold, effect, batch } = api;
const force = api.force ?? (() => {});
const lanes = [];
let sinkEffects = 0;
for (let l = 0; l < K; l++) {
  const sig = Array.from({ length: d }, () => signal(0));
  // qc = 0 keeps the phase-2 getter unchanged; the payload result is kept
  // alive through a global sink.
  const kids = sig.map((s) =>
    qc
      ? computed(() => {
          childCalls++;
          const v = readSignal(s);
          childSink ^= work(v, qc);
          return v & 1;
        })
      : computed(() => {
          childCalls++;
          return readSignal(s) & 1;
        }),
  );
  const parent = computed(() => {
    parentCalls++;
    let acc = l;
    for (let i = 0; i < d; i++) acc = (Math.imul(acc, 31) + compute(kids[i])) | 0;
    return work(acc, q);
  });
  if (viaEffect) effect(() => void (sinkEffects ^= compute(parent)));
  else hold(parent);
  force(parent);
  compute(parent);
  lanes.push({ s: sig[p], parent });
}

let t = 0;
function mutate() {
  t++;
  if (kase === "revert") {
    for (let l = 0; l < K; l++) {
      const s = lanes[l].s;
      if (viaEffect) batch(() => (set(s, t), set(s, 0)));
      else set(s, t), set(s, 0);
    }
  } else if (kase === "cutoff") {
    for (let l = 0; l < K; l++) set(lanes[l].s, 2 * t);
  } else {
    for (let l = 0; l < K; l++) set(lanes[l].s, t);
  }
}
let sink = 0;
function demand() {
  for (let l = 0; l < K; l++) sink = (sink + compute(lanes[l].parent)) | 0;
}

if (verify) {
  for (let i = 0; i < 8; i++) mutate(), demand();
  const p0 = parentCalls;
  const c0 = childCalls;
  const e0 = api.counters().edges;
  let checksum = 7;
  const steps = 64;
  for (let i = 0; i < steps; i++) {
    mutate();
    for (let l = 0; l < K; l++) checksum = (Math.imul(checksum, 31) + compute(lanes[l].parent)) | 0;
  }
  const n = steps * K;
  console.log(JSON.stringify({
    runtime: api.name, d, kase, q, qc, K, effect: viaEffect, checksum,
    parentPerLaneStep: (parentCalls - p0) / n,
    childPerLaneStep: (childCalls - c0) / n,
    edgesPerLaneStep: (api.counters().edges - e0) / n,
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

const empty = [];
for (let i = 0; i < 2000; i++) {
  const a = now();
  const b = now();
  empty.push(Number(b - a));
}
const timer = median(empty);

const warmEnd = performance.now() + 150;
while (performance.now() < warmEnd) mutate(), demand();

// 64 calls per sample: enough above the timer, and bounded in q.
const reps = 64;
const payload = [];
for (let i = 0; i < 100; i++) {
  const a = now();
  for (let l = 0; l < reps; l++) sink ^= work(l + i, q);
  payload.push(Math.max(0, Number(now() - a) - timer) / reps);
}
const payloadChild = [];
for (let i = 0; qc && i < 100; i++) {
  const a = now();
  for (let l = 0; l < reps; l++) sink ^= work(l + i, qc);
  payloadChild.push(Math.max(0, Number(now() - a) - timer) / reps);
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
  runtime: api.name, d, kase, q, qc, K, batches: mut.length, timerNs: timer,
  payloadNs: median(payload), payloadChildNs: qc ? median(payloadChild) : 0,
  mutationNs: median(mut), demandNs: median(dem), e2eNs: median(e2e),
  e2eQ1: quart(e2e, 0.25), e2eQ3: quart(e2e, 0.75),
  sink: (sink ^ sinkEffects ^ childSink) & 1,
}));
