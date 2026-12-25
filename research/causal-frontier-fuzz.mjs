// Differential fuzz of the causal frontier against another kernel: the order
// of runs, values and errors must agree. Ablations must diverge, except the
// last one, whose line keeps no answer right and only frees memory.
//
// A program that demands a node while it runs is outside the contract (C1),
// and the other kernel itself answers it one way with one cause and another
// way with two. Its development build is the referee: a difference counts
// only if no such demand came before it.
//
//   node research/causal-frontier-fuzz.mjs --main <src> --variant <n> [--seconds 60] [--from 1] [--workers 1]
import { execFile } from "node:child_process";
import path from "node:path";
import { build, root } from "./causal-frontier-build.mjs";

const arg = (name, value) => {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? value : process.argv[at + 1];
};
// Fuzz graphs are small, so call short walks long and let a frontier reach
// d / 2. `eager` also charts at the first long walk, not at the second.
const small = [
  ["  Wide = 32,", "  Wide = 2,"],
  ["+ Causal.Chart) >> 4) + 2", "+ Causal.Chart) >> 1) + 2"],
];
const eager = [...small, ["if (first.gen !== ~n.gen) first.gen = ~n.gen;\n  else chart(n);", "chart(n);"]];
const variants = [
  { name: "frontier, eager", edits: eager, diverges: false },
  { name: "frontier, small thresholds", edits: small, diverges: false },
  { name: "frontier as built", edits: [], diverges: false },
  { name: "ablation: causes in arrival order (D1)", diverges: true,
    edits: [...eager, ["head.ver < Causal.Cell ? order(head) : head", "head"]] },
  { name: "ablation: a run keeps the chart", diverges: true,
    edits: [...eager, ["  if (n.gen >= 0) {\n", "  if (n.firstDep === null) {\n"]] },
  { name: "ablation: a node joins causes while it runs", diverges: true,
    edits: [...eager, ["  if ((n.flags & (Flag.Busy | Flag.Dirty)) !== 0) return;\n", ""]] },
  { name: "without the frontier's line in cutDeps", diverges: false,
    edits: [...eager, ["    if (w !== null && w.ver <= Causal.Cell) c.witness = null;\n", ""]] },
];

function random(seed) {
  let a = seed >>> 0;
  return (n) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
}

/** Writes inside computations stop here, so every program terminates. */
const FUEL = 1500;

// Signals -> cut-off computeds (some throw, some write) -> wide computeds
// (static, rotated or strided reads; some catch, some write) -> a join ->
// watchers.
function program(q, seed, log = []) {
  const r = random(seed);
  const size = 6 + r(30);
  const s = Array.from({ length: size }, (_, i) => q.signal(i));
  const flip = q.signal(0);
  const turn = q.signal(0);
  const gates = s.map((x, i) => {
    const m = 1 + r(4);
    const bad = r(10) === 0;
    const writes = r(14) === 0 ? r(size) : -1;
    const second = r(4) === 0 ? r(size) : -1;
    return q.computed(() => {
      const v = q.read(x);
      log.push("g" + i);
      if (second >= 0) q.read(s[second]);
      if (bad && v % 7 === 3) throw new Error("bad" + i);
      if (writes > i && v % 5 === 2 && log.length < FUEL) q.set(s[writes], v + 1);
      return Math.floor(v / (m * 3));
    });
  });
  const wide = Array.from({ length: 1 + r(3) }, (_, w) => {
    const shape = r(3);
    const stride = 1 + r(3);
    const writes = r(4);
    const catches = r(3) === 0;
    return q.computed(() => {
      log.push("w" + w);
      let sum = 0;
      const k = shape === 1 ? q.read(turn) : 0;
      const step = shape === 2 && q.read(flip) % 2 === 1 ? stride : 1;
      for (let i = 0; i < gates.length; i += step) {
        const g = gates[(i + k) % gates.length];
        if (catches) {
          try { sum += q.read(g); } catch { sum += 100; }
        } else sum += q.read(g);
        if (log.length >= FUEL) continue;
        if (writes === 1 && i === 3 && sum % 4 === 1) q.set(s[(sum + 5) % size], sum);
        // Several sources this run has read change under it.
        if (writes === 2 && i === 4 && sum % 3 === 1) for (let j = 0; j < 4; j++) q.set(s[(j + k) % size], sum + 7 * j);
      }
      return sum;
    });
  });
  const top = q.computed(() => {
    log.push("t");
    let sum = 0;
    for (const w of wide) sum += q.read(w) >> 1;
    return sum;
  });
  const act = (tag, fn) => {
    try { log.push(tag + "=" + fn()); } catch (error) { log.push(tag + "!" + error.message); }
  };
  const effects = [];
  const watch = (tag, node) => act("e", () => {
    effects.push(q.effect(() => void log.push(tag + q.read(node))));
    return 1;
  });
  if (r(2) === 0) watch("E", top);
  if (r(3) === 0) watch("F", wide[0]);
  for (let step = 0; step < 24; step++) {
    const op = r(20);
    if (op < 11) act("b", () => q.batch(() => { for (let j = 1 + r(5); j > 0; j--) q.set(s[r(size)], r(40)); return 0; }));
    else if (op < 13) act("g", () => q.peek(gates[r(size)]));
    else if (op < 17) act("w", () => q.peek(wide[r(wide.length)]));
    else if (op < 18) act("t", () => q.peek(top));
    else if (op === 18) act("r", () => q.set(r(2) === 0 ? flip : turn, r(size)));
    else if (r(12) === 0) act("d", () => q.dispose(r(2) === 0 && effects.length > 0 ? effects.pop() : gates[r(size)]));
  }
  act("t", () => q.peek(top));
  for (const w of wide) act("w", () => q.peek(w));
  for (const e of effects) q.dispose(e);
  if (!q.idle()) log.push("not idle");
  return log.join(" ");
}

const { name, edits, diverges } = variants[+arg("variant", 0)];
const budget = +arg("seconds", 60) * 1000;
const from = +arg("from", 1);
const workers = +arg("workers", 1);

function report({ programs, diverged, first, excused, before, checks, cells, charts, compares }) {
  const seed = diverged > 0 ? ` (first seed ${first})` : "";
  console.log(`| ${name} | ${programs} | ${diverged}${seed} | ${excused} | ${before} → ${checks} | ${cells} | ${charts} | ${compares} |`);
  if (diverged > 0 !== diverges) {
    console.error(diverges ? "the ablation survived" : "diverged");
    process.exitCode = 1;
  }
}

if (workers > 1) {
  // Disjoint seed ranges in parallel; the verdict is on their sum.
  const one = (i) => new Promise((resolve, reject) => {
    const args = ["--main", arg("main"), "--variant", arg("variant", "0"), "--seconds", arg("seconds", "60"), "--from", String(from + i * 50_000_000), "--json"];
    execFile(process.execPath, [import.meta.filename, ...args], (error, stdout, stderr) => (error ? reject(new Error(stderr || error.message)) : resolve(JSON.parse(stdout))));
  });
  const parts = await Promise.all(Array.from({ length: workers }, (_, i) => one(i)));
  report(parts.reduce((a, b) => Object.fromEntries(Object.keys(a).map((k) => [k, k === "first" ? a.first || b.first : a[k] + b[k]]))));
  process.exit();
}
const id = `${arg("variant", 0)}-${from}`;
const main = await build(`fuzz-main-${id}`, path.resolve(arg("main")));
const next = await build(`fuzz-${id}`, path.join(root, "src"), edits);
const run = (q, seed, log) => {
  try { return program(q, seed, log); } catch (error) { return "escaped " + error.message; }
};

/** Whether the program demands a running node (C1) before its runs differ. */
function outside(referee, seed) {
  const log = [];
  let at = Infinity;
  const guard = (fn) => (...args) => {
    try { return fn(...args); } catch (error) {
      if (error.message === "Cycle detected") at = Math.min(at, log.length);
      throw error;
    }
  };
  const logs = [[], []];

  run({ ...referee, read: guard(referee.read), peek: guard(referee.peek), set: guard(referee.set), batch: guard(referee.batch) }, seed, log);
  run(main, seed, logs[0]);
  run(next, seed, logs[1]);
  const differ = logs[0].findIndex((entry, i) => entry !== logs[1][i]);

  return at <= (differ < 0 ? logs[0].length : differ);
}
let referee = null;
let programs = 0;
let diverged = 0;
let first = 0;
let excused = 0;
for (const start = performance.now(); performance.now() - start < budget; programs++) {
  const seed = from + programs;

  if (run(main, seed) === run(next, seed)) continue;
  referee ??= await build(`fuzz-referee-${id}`, path.resolve(arg("main")), [], true);
  if (outside(referee, seed)) excused++;
  else if (diverged++ === 0) first = seed;
}
const { cells, charts, compares, checks } = next.stats;
const total = { programs, diverged, first, excused, before: main.stats.checks, checks, cells, charts, compares };
if (process.argv.includes("--json")) console.log(JSON.stringify(total));
else report(total);
