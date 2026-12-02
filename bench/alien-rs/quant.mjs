// Quant worker for the alien-signals-rs comparison. One case per process:
//   node --expose-gc bench/alien-rs/quant.mjs 10x100
// Prints {"ns":<median ns/iter>,"batch":<steps per batch>}.
//
// Graph and step are those of alien-signals-rs benches/propagate.rs: W chains
// of H computeds over one source, one effect at the end of each chain; the
// step is `src.set(src.get() + 1)`. The timing protocol is shared with
// rust/src/main.rs and must stay identical to it.

import { computed, effect, read, set, signal } from "../../dist/index.js";

const WARMUP_MS = 300;
const WARMUP_STEPS = 2000;
const BATCH_MS = 10;
const BATCHES = 21;

const [w, h] = process.argv[2].split("x").map(Number);

const src = signal(1);
const seen = new Array(w).fill(0);
for (let i = 0; i < w; i++) {
  let last = src;
  for (let j = 0; j < h; j++) {
    const prev = last;
    last = computed(() => read(prev) + 1);
  }
  const tail = last;
  effect(() => {
    seen[i] = read(tail);
  });
}
const step = () => set(src, read(src) + 1);

let steps = 0;
const t0 = performance.now();
while (steps < WARMUP_STEPS || performance.now() - t0 < WARMUP_MS) {
  step();
  steps++;
}

let n = 1;
for (;;) {
  const a = performance.now();
  for (let k = 0; k < n; k++) step();
  if (performance.now() - a >= BATCH_MS) break;
  n *= 2;
}

globalThis.gc?.();
const samples = [];
for (let b = 0; b < BATCHES; b++) {
  const a = process.hrtime.bigint();
  for (let k = 0; k < n; k++) step();
  samples.push(Number(process.hrtime.bigint() - a) / n);
}

const expected = read(src) + h;
for (let i = 0; i < w; i++) {
  if (seen[i] !== expected) {
    throw new Error(`${w}x${h}: chain ${i} saw ${seen[i]}, want ${expected}`);
  }
}

samples.sort((a, b) => a - b);
process.stdout.write(
  JSON.stringify({ ns: samples[BATCHES >> 1], batch: n }) + "\n",
);
