// The adversarial ladder of CAUSAL-FRONTIER.md, counted: structural work per
// step on another kernel and on this one. Counting, not timing.
//
//   node research/causal-frontier.mjs --main <src> [--d 1024]
import path from "node:path";
import v8 from "node:v8";
import { build, root } from "./causal-frontier-build.mjs";

const arg = (name, value) => {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? value : process.argv[at + 1];
};
const D = +arg("d", 1024);
const kernels = [await build("main", path.resolve(arg("main"))), await build("next", path.join(root, "src"))];
const spread = (d, k) => Array.from({ length: k }, (_, j) => Math.floor(((j + 0.5) * d) / k));

/** d cut-off gates over d signals and a consumer that reads them all. */
function wide(q, { d = D, order = (i) => i, gate = (v) => v >= 0, watcher = false } = {}) {
  const s = Array.from({ length: d }, (_, i) => q.signal(i));
  const g = s.map((x, i) => q.computed(() => gate(q.read(x), i, s)));
  const body = () => { let n = 0; for (let i = 0; i < d; i++) if (q.read(g[order(i)])) n++; return n; };
  const w = watcher ? q.effect(() => void body()) : q.computed(body);
  if (!watcher) q.peek(w);
  let tick = d;
  return { s, g, w, write: (at) => q.batch(() => { for (const i of at) q.set(s[i], ++tick); }) };
}
const ladder = {
  "A one": (q) => { const x = wide(q); return () => { x.write([D >> 1]); q.peek(x.w); }; },
  "B two far": (q) => { const x = wide(q); return () => { x.write([D - 1, 1]); q.peek(x.w); }; },
  "C 16 scattered": (q) => { const x = wide(q); const at = spread(D, 16).map((i, j) => (j % 2 ? i : D - 1 - i)); return () => { x.write(at); q.peek(x.w); }; },
  "D one repeated ×64": (q) => { const x = wide(q); return () => { for (let j = 0; j < 64; j++) { x.write([7]); q.peek(x.g[7]); } x.write([9]); q.peek(x.w); }; },
  "E two alternating ×64": (q) => { const x = wide(q); return () => { for (let j = 0; j < 64; j++) { x.write([j % 2 ? 7 : D - 7]); q.peek(x.g[j % 2 ? 7 : D - 7]); } q.peek(x.w); }; },
  "F k = d / 64": (q) => { const x = wide(q); return () => { x.write(spread(D, D >> 6)); q.peek(x.w); }; },
  "F k = d / 8": (q) => { const x = wide(q); return () => { x.write(spread(D, D >> 3)); q.peek(x.w); }; },
  "I a cause writes a source ahead": (q) => { const x = wide(q, { gate: (v, i, s) => { if (i === 5) q.set(s[D - 5], v); return v >= 0; } }); return () => { x.write([5, 9]); q.peek(x.w); }; },
  "J two levels, 4 causes each": (q) => { const xs = Array.from({ length: 64 }, () => wide(q, { d: 64 })); const w = q.computed(() => { let n = 0; for (const x of xs) n += q.read(x.w); return n; }); q.peek(w); return () => { q.batch(() => { for (const i of [3, 20, 40, 60]) xs[i].write([5, 20, 40, 60].slice(0, 4)); }); q.peek(w); }; },
  "K a cause throws, demanded ×8": (q) => { const x = wide(q, { gate: (v) => { if (v < 0) throw new Error("bad"); return true; } }); let v = D; return () => { q.batch(() => { q.set(x.s[3], ++v); q.set(x.s[D >> 1], -v); }); for (let j = 0; j < 8; j++) { try { q.peek(x.w); } catch { /* expected */ } } q.set(x.s[D >> 1], v); q.peek(x.w); }; },
  "M 64 consumers of the same 64 gates, 2 causes": (q) => { const x = wide(q, { d: 64 }); const ws = Array.from({ length: 64 }, () => q.computed(() => { let n = 0; for (const g of x.g) if (q.read(g)) n++; return n; })); for (const w of ws) q.peek(w); return () => { x.write([60, 3]); for (const w of ws) q.peek(w); }; },
  "O 32 causes below one edge": (q) => { const x = wide(q); const a = Array.from({ length: 32 }, (_, i) => q.signal(i)); const m = a.map((v) => q.computed(() => q.read(v) >= 0)); const j = q.computed(() => m.every((c) => q.read(c))); const w = q.computed(() => { q.read(x.g[0]); q.read(j); let n = 0; for (const g of x.g) if (q.read(g)) n++; return n; }); q.peek(w); let t = 32; return () => { q.batch(() => { for (const v of a) q.set(v, ++t); }); q.peek(w); }; },
  "P one cause over three edges": (q) => { const x = wide(q); const a = q.signal(0); const c = [1, 2, 3].map((k) => q.computed(() => q.read(a) >= -k)); const w = q.computed(() => { let n = 0; for (let i = 0; i < D; i++) { if (q.read(x.g[i])) n++; if (i % (D >> 2) === 5 && i > 5) q.read(c[(i / (D >> 2) - 1) | 0]); } return n; }); q.peek(w); let t = 0; return () => { q.set(a, ++t); q.peek(w); }; },
  "Q order changes every wave": (q) => { let k = 0; const turn = q.signal(0); const x = wide(q, { order: (i) => { if (i === 0) k = q.read(turn); return (i + k) % D; } }); return (i) => { q.set(turn, i % D); q.peek(x.w); x.write([1, D - 9]); q.peek(x.w); }; },
  "Q2 the moved edge is a cause every wave": (q) => { let k = 0; const turn = q.signal(0); const x = wide(q, { order: (i) => { if (i === 0) k = q.read(turn); return (i + k) % D; } }); return (i) => { q.set(turn, i % D); q.peek(x.w); x.write([(i - 1 + D) % D, (i + (D >> 1)) % D]); q.peek(x.w); }; },
  "Q3 the same, 4 waves per change of order": (q) => { let k = 0; const turn = q.signal(0); const x = wide(q, { order: (i) => { if (i === 0) k = q.read(turn); return (i + k) % D; } }); return (i) => { q.set(turn, i % D); q.peek(x.w); for (let j = 0; j < 4; j++) { x.write([(i - 1 + D) % D, (i + (D >> 1)) % D]); q.peek(x.w); } }; },
  "R the last edge has moved, 3 causes": (q) => { let k = 0; const turn = q.signal(0); const x = wide(q, { order: (i) => { if (i === 0) k = q.read(turn); return (i + k) % D; } }); x.write([1, D - 9]); q.peek(x.w); q.set(turn, 1); q.peek(x.w); return () => { x.write([5, D >> 1, D - 9]); q.peek(x.w); }; },
  "Y two signals meet at one node (no undirected cycle)": (q) => { const a = q.signal(0), b = q.signal(0); const l = q.computed(() => q.read(a) >= 0), r = q.computed(() => q.read(b) >= 0); const x = wide(q); const w = q.computed(() => { q.read(l); let n = 0; for (const g of x.g) if (q.read(g)) n++; return q.read(r) ? n : 0; }); q.peek(w); let v = 0; return () => { q.batch(() => { q.set(a, ++v); q.set(b, v); }); q.peek(w); }; },
  "S the reader indexes its list, one cause": (q) => { const x = wide(q); const o = Array.from({ length: 64 }, (_, i) => q.signal(i)); const crowd = Array.from({ length: 16 }, () => q.computed(() => o.reduce((n, v) => n + q.read(v), 0))); for (const c of crowd) q.peek(c); const flip = q.signal(0); const r = q.computed(() => { const k = q.read(flip); let n = 0; for (let i = 0; i < 64; i++) n += q.read(o[(i * 37 + k * 11) % 64]); return n + q.read(x.w); }); q.peek(r); return (i) => { q.batch(() => { q.set(flip, i + 1); x.write([D >> 1]); }); q.peek(r); }; },
  "T dense, k = d": (q) => { const x = wide(q); const all = spread(D, D); return () => { x.write(all); q.peek(x.w); }; },
  "T2 dense on a charted node": (q) => { const x = wide(q); const all = spread(D, D); return (i) => { x.write(i < WARM ? [1, D - 1] : all); q.peek(x.w); }; },
  "T3 the same, causes in shuffled order": (q) => { const x = wide(q); const all = spread(D, D).map((v, i) => [Math.imul(i + 1, 2654435761) >>> 0, v]).sort((a, b) => a[0] - b[0]).map((p) => p[1]); return (i) => { x.write(i < WARM ? [1, D - 1] : all); q.peek(x.w); }; },
  "V diamonds ×256 (d = 2)": (q) => { const a = q.signal(0); let n = q.computed(() => q.read(a) >= 0); for (let i = 0; i < 256; i++) { const p = n; const l = q.computed(() => q.read(p)); const r = q.computed(() => q.read(p)); n = q.computed(() => q.read(l) && q.read(r)); } q.peek(n); let t = 0; return () => { q.set(a, ++t); q.peek(n); }; },
  "W watcher, one cause": (q) => { const x = wide(q, { watcher: true }); return () => x.write([D >> 1]); },
};
const fields = ["runs", "marks", "checks", "cells", "compares", "charted"];
const WARM = 4;
const STEPS = 8;
console.log(`d = ${D}; per step, after ${WARM} steps\n\n| step | runs | marks | checks, main | checks | cells | compares | charted |\n| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |`);
for (const [name, setup] of Object.entries(ladder)) {
  const [a, b] = kernels.map((q) => {
    const step = setup(q);
    for (let i = 0; i < WARM; i++) step(i);
    const before = { ...q.stats };
    for (let i = 0; i < STEPS; i++) step(WARM + i);
    return Object.fromEntries(fields.map((f) => [f, ((q.stats[f] ?? 0) - (before[f] ?? 0)) / STEPS]));
  });
  if (a.runs !== b.runs || a.marks !== b.marks) throw new Error(`${name}: runs or marks differ`);
  const n = (x) => (Number.isInteger(x) ? x : x.toFixed(1));
  console.log(`| ${name} | ${n(b.runs)} | ${n(b.marks)} | ${n(a.checks)} | ${n(b.checks)} | ${n(b.cells)} | ${n(b.compares)} | ${n(b.charted)} |`);
}

// Retirement: cells a clean node still holds after a validation that ended in
// a run, before and after its next mark.
{
  const [, q] = kernels;
  const k = D >> 5;
  const x = wide(q, { gate: (v, i) => (i === 0 ? v : v >= 0) });
  const held = () => { let n = 0; if (x.w.witness?.prevSub === null) for (let c = x.w.witness; c !== null; c = c.nextSub) n++; return n; };
  for (let i = 0; i < WARM; i++) { x.write([1, D - 1]); q.peek(x.w); }
  x.write([0, ...spread(D, k)]);
  v8.setFlagsFromString("--allow-natives-syntax");
  const sameMap = new Function("a", "b", "return %HaveSameMap(a, b)");
  v8.setFlagsFromString("--no-allow-natives-syntax");
  if (x.w.witness.prevSub !== null) throw new Error("no frontier to compare");
  if (!sameMap(x.w.witness, x.w.firstDep)) throw new Error("a cell and a live edge have different maps");
  q.peek(x.w);
  const rest = held();
  x.write([1]);
  console.log(`\ncells at rest after a run, ${k + 1} causes: ${rest}; after the next mark: ${held()}. A cell shares a live edge's map.`);
}
