// Headless copies of site/src/scripts/life.ts and fireflies.ts (no canvas, fixed
// neighbours, seeded random). Template for callable-lowering-ab.mjs: *_S / RS(x)
// mark standalone bindings, *_C / RC(x) array-held instances; each becomes the
// core form (cRead(x)) or the callable form (x()) per variant. Nothing else differs.
import { batch, effect, read as cRead, signal as cSignal, computed as cComputed, set as cSet, update as cUpdate } from "__CORE__";
import { signal as mSignal, computed as mComputed, set as mSet, update as mUpdate } from "__MAIN__";

const [, , model, STEPS = "300", WARM = "100"] = process.argv;
const steps = +STEPS, warm = +WARM;

function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function life() {
  const COLS = 96, ROWS = 56, N = COLS * ROWS;
  const NB = new Int32Array(N * 8);
  for (let i = 0, k = 0; i < N; i++) {
    const x = i % COLS, y = (i / COLS) | 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++)
      if (dx || dy) NB[k++] = ((y + dy + ROWS) % ROWS) * COLS + ((x + dx + COLS) % COLS);
  }
  const evolve = (cells) => {
    const next = new Uint8Array(N);
    for (let i = 0, k = 0; i < N; i++, k += 8) {
      const n = cells[NB[k]] + cells[NB[k + 1]] + cells[NB[k + 2]] + cells[NB[k + 3]]
        + cells[NB[k + 4]] + cells[NB[k + 5]] + cells[NB[k + 6]] + cells[NB[k + 7]];
      next[i] = n === 3 || (n === 2 && cells[i]) ? 1 : 0;
    }
    return next;
  };
  let paints = 0, lit = 0;
  const r = rng(7), c0 = new Uint8Array(N);
  for (let i = 0; i < N; i++) c0[i] = r() < 0.3 ? 1 : 0;
  const board = SIG_S({ generation: 0, cells: c0 });
  const generation = SIG_S(0);
  const world = COMP_S((prev) => {
    const base = RS(board), target = RS(generation);
    let w = prev.from === base ? prev : { ...base, from: base };
    while (w.generation < target) w = { from: base, generation: w.generation + 1, cells: evolve(w.cells) };
    return w;
  }, { from: null, generation: 0, cells: new Uint8Array(N) });
  const cells = Array.from({ length: N }, (_, i) => COMP_C(() => RS(world).cells[i]));
  cells.forEach((cell) => effect(() => { paints++; if (RC(cell)) lit++; }));
  // Re-seed every 150 generations so the soup never settles.
  let g = 0;
  return () => {
    if (++g % 150 === 0) batch(() => {
      const c = new Uint8Array(N);
      for (let i = 0; i < N; i++) c[i] = r() < 0.3 ? 1 : 0;
      SET_S(generation, 0); SET_S(board, { generation: 0, cells: c });
    });
    else UPD_S(generation, (n) => n + 1);
    return paints + lit;
  };
}

function fireflies() {
  const N = 600, K = 8, DT = 0.01, EPS = 0.11, REFRACTORY = 30;
  const r = rng(11);
  const near = Array.from({ length: N }, () => Array.from({ length: K }, () => (r() * N) | 0));
  let runs = 0;
  const tick = SIG_S(0), epoch = SIG_S(0);
  const pulse = near.map(() => SIG_C(0));
  const firefly = pulse.map((inbox, i) => COMP_C((prev) => {
    runs++;
    const t = RS(tick), e = RS(epoch);
    let phase = prev.epoch === e ? prev.phase + (t - prev.tick) * DT : r();
    let lit = prev.epoch === e ? prev.lit : -1e9;
    const incoming = RC(inbox);
    if (incoming) {
      UPD_C(inbox, () => 0);
      if (t - lit > REFRACTORY) phase += incoming;
    }
    if (phase >= 1) {
      phase = 0; lit = t;
      for (const j of near[i]) UPD_C(pulse[j], (x) => x + EPS);
    }
    if (e === prev.epoch && t === prev.tick && phase === prev.phase && lit === prev.lit) return prev;
    return { epoch: e, tick: t, phase, lit };
  }, { epoch: -1, tick: 0, phase: 0, lit: -1e9 }));
  effect(() => { for (const f of firefly) RC(f); });
  UPD_S(epoch, (n) => n + 1);
  return () => { UPD_S(tick, (t) => t + 1); return runs; };
}

const make = { life, fireflies }[model];
globalThis.gc?.(); const h0 = process.memoryUsage().heapUsed;
const c0 = performance.now();
const step = make();
const build = performance.now() - c0;
globalThis.gc?.(); const heap = process.memoryUsage().heapUsed - h0;
let sink = 0;
for (let i = 0; i < warm; i++) sink += step();
const t0 = performance.now();
for (let i = 0; i < steps; i++) sink += step();
const per = (performance.now() - t0) / steps;
console.log(JSON.stringify({ per, build, heap, sink }));
