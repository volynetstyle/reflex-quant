// Executable model for research/ALIEN-TRACE-BOUND.md.
//
// Subject: alien-signals, branch cursor/near-optimal-signal-redesign-6a0e at
// d5e55416566b9fcd6b7a029d1fd2b2160ee8cdff, next/tests/bound.spec.ts ("trace"
// and "memo" reference models).
//
// No reactive runtime is involved: this file answers only how many getter
// calls a node needs for a given amount of retained execution history.
//
//   node research/alien-trace-bound.mjs            # exhaustive to length 10
//   node research/alien-trace-bound.mjs --quick    # length 8, smaller samples
//   node research/alien-trace-bound.mjs --write    # also write the results JSON
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";

const quick = process.argv.includes("--quick");
const results = { subject: "stackblitz/alien-signals@d5e55416566b9fcd6b7a029d1fd2b2160ee8cdff", node: process.version };

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------ policies on run identities
// A request is the identity of the run the node's getter would make now. A
// miss is a getter call. Every cache starts empty.

/** LAST1: one slot, always holds the run made at the latest miss (Alien trace). */
function last1(seq) {
  let slot = -1;
  let misses = 0;
  for (const r of seq) {
    if (r !== slot) {
      misses++;
      slot = r;
    }
  }
  return misses;
}

/** LRU-k: k slots, every miss is admitted, the least recently used goes. */
function lru(seq, k) {
  const cache = [];
  let misses = 0;
  for (const r of seq) {
    const i = cache.indexOf(r);
    if (i >= 0) {
      cache.splice(i, 1);
      cache.push(r);
      continue;
    }
    misses++;
    if (cache.length === k) cache.shift();
    cache.push(r);
  }
  return misses;
}

/**
 * OPT-k (Belady with bypass): offline. On a miss, of cache ∪ {current} keep
 * the k identities used soonest; the current run is not admitted if its next
 * use is the farthest.
 */
function belady(seq, k) {
  const n = seq.length;
  const next = new Array(n);
  const seen = new Map();
  for (let t = n - 1; t >= 0; t--) {
    next[t] = seen.get(seq[t]) ?? Infinity;
    seen.set(seq[t], t);
  }
  const cache = new Map();
  let misses = 0;
  for (let t = 0; t < n; t++) {
    const r = seq[t];
    if (cache.has(r)) {
      cache.set(r, next[t]);
      continue;
    }
    misses++;
    if (cache.size < k) {
      cache.set(r, next[t]);
      continue;
    }
    let far = r;
    let farNext = next[t];
    for (const [id, use] of cache) {
      if (use > farNext) {
        far = id;
        farNext = use;
      }
    }
    if (far !== r) {
      cache.delete(far);
      cache.set(r, next[t]);
    }
  }
  return misses;
}

/** Exact offline optimum with bypass, by dynamic programming over cache sets (ids < 31). */
function optDP(seq, k) {
  let dp = new Map([[0, 0]]);
  for (const r of seq) {
    const bit = 1 << r;
    const nx = new Map();
    const put = (s, c) => {
      const o = nx.get(s);
      if (o === undefined || c < o) nx.set(s, c);
    };
    for (const [s, c] of dp) {
      if (s & bit) {
        put(s, c);
        continue;
      }
      put(s, c + 1); // bypass
      if (popcount(s) < k) put(s | bit, c + 1);
      else for (let x = s; x !== 0; x &= x - 1) put((s & ~(x & -x)) | bit, c + 1);
    }
    dp = nx;
  }
  return Math.min(...dp.values());
}

function popcount(x) {
  let c = 0;
  for (; x !== 0; x &= x - 1) c++;
  return c;
}

/** MEMO∞: every run ever made (Alien memo); misses are the distinct identities. */
const memo = (seq) => new Set(seq).size;

// ------------------------------------------- layer 1a: exhaustive, A2 theorem

function* sequences(alphabet, length) {
  const seq = new Array(length).fill(0);
  for (;;) {
    yield seq;
    let i = length - 1;
    while (i >= 0 && seq[i] === alphabet - 1) seq[i--] = 0;
    if (i < 0) return;
    seq[i]++;
  }
}

const maxLength = quick ? 8 : 10;
const exhaustive = [];
for (let a = 2; a <= 4; a++) {
  let count = 0;
  let worst = 0;
  let witness = null;
  const lruWorst = {};
  for (let len = 1; len <= maxLength; len++) {
    for (const seq of sequences(a, len)) {
      count++;
      const l1 = last1(seq);
      assert.equal(l1, lru(seq, 1), "LAST1 is LRU-1");
      const o1 = optDP(seq, 1);
      assert.equal(belady(seq, 1), o1, `Belady-1 exact on ${seq}`);
      assert.ok(l1 <= 2 * o1 - 1, `A2 violated on ${seq}: LAST1 ${l1}, OPT1 ${o1}`);
      if (len % 2 === 1 && seq.every((x, i) => x === i % 2)) assert.equal(l1, 2 * o1 - 1, "toggle is tight at odd length");
      const ratio = l1 / o1;
      if (ratio > worst) {
        worst = ratio;
        witness = { seq: seq.slice(), last1: l1, opt1: o1 };
      }
      for (let k = 2; k < a; k++) {
        const ok = optDP(seq, k);
        assert.equal(belady(seq, k), ok, `Belady-${k} exact on ${seq}`);
        const lk = lru(seq, k);
        assert.ok(ok <= lk, "OPT-k ≤ LRU-k");
        lruWorst[k] = Math.max(lruWorst[k] ?? 0, lk / ok);
      }
    }
  }
  exhaustive.push({ alphabet: a, maxLength, sequences: count, maxLast1OverOpt1: worst, witness, maxLruOverOpt: lruWorst });
}
results.exhaustive = exhaustive;

// Toggle family: the ratio tends to 2 (A2 is tight).
results.toggle = [10, 100, 1000, 10000].map((n) => {
  const seq = Array.from({ length: n }, (_, i) => i % 2);
  return { n, last1: last1(seq), opt1: belady(seq, 1), ratio: last1(seq) / belady(seq, 1) };
});

// ---------------------------------------- layer 1b: trace semantics -> identity
// A getter is a deterministic decision tree over variables: it reads a
// variable, branches on its value, and ends in a result. A run's trace is its
// sequence of (variable, value). Repeated reads are omitted: they add no
// information, and Alien records a dependency once per run.

function runTree(tree, state) {
  const trace = [];
  let node = tree;
  while (node.leaf === undefined) {
    const x = state[node.v];
    trace.push(node.v, x);
    node = node.kids[x];
  }
  return { trace, result: node.leaf };
}
const valid = (trace, state) => {
  for (let i = 0; i < trace.length; i += 2) if (state[trace[i]] !== trace[i + 1]) return false;
  return true;
};
const ident = (run) => run.trace.join(",") + "|" + run.result;

/** Every decision tree of depth ≤ depth over vars with domain d and results {0,1}. */
function* trees(vars, d, depth, used = 0) {
  yield { leaf: 0 };
  yield { leaf: 1 };
  if (depth === 0) return;
  for (let v = 0; v < vars; v++) {
    if (used & (1 << v)) continue;
    const sub = [...trees(vars, d, depth - 1, used | (1 << v))];
    const pick = new Array(d).fill(0);
    for (;;) {
      yield { v, kids: pick.map((i) => sub[i]) };
      let i = d - 1;
      while (i >= 0 && pick[i] === sub.length - 1) pick[i--] = 0;
      if (i < 0) break;
      pick[i]++;
    }
  }
}

function randomTree(rand, vars, d, depth, used = 0) {
  const free = [];
  for (let v = 0; v < vars; v++) if (!(used & (1 << v))) free.push(v);
  if (depth === 0 || free.length === 0 || rand() < 0.2) return { leaf: Math.floor(rand() * 3) };
  const v = free[Math.floor(rand() * free.length)];
  return { v, kids: Array.from({ length: d }, () => randomTree(rand, vars, d, depth - 1, used | (1 << v))) };
}

function states(vars, d) {
  const out = [];
  const s = new Array(vars).fill(0);
  for (;;) {
    out.push(s.slice());
    let i = vars - 1;
    while (i >= 0 && s[i] === d - 1) s[i--] = 0;
    if (i < 0) return out;
    s[i]++;
  }
}

/** (1) A run is valid at a state iff it is that state's run. */
function checkUniqueness(tree, all) {
  const runs = all.map((s) => runTree(tree, s));
  for (let i = 0; i < all.length; i++)
    for (let j = 0; j < all.length; j++)
      assert.equal(valid(runs[i].trace, all[j]), ident(runs[i]) === ident(runs[j]), "uniqueness");
}

/** (2) A cache of traces checked by validation misses exactly as the identity model. */
function checkBridge(tree, walk) {
  const ids = walk.map((s) => ident(runTree(tree, s)));
  const intern = new Map();
  const seq = ids.map((id) => intern.get(id) ?? (intern.set(id, intern.size), intern.size - 1));
  for (const k of [1, 2, 4, Infinity]) {
    const cache = [];
    let misses = 0;
    for (const s of walk) {
      const hits = cache.filter((run) => valid(run.trace, s));
      assert.ok(hits.length <= 1, "at most one cached trace is valid");
      if (hits.length === 1) {
        cache.splice(cache.indexOf(hits[0]), 1);
        cache.push(hits[0]);
        continue;
      }
      misses++;
      if (cache.length === k) cache.shift();
      cache.push(runTree(tree, s));
    }
    const model = k === Infinity ? memo(seq) : lru(seq, k);
    assert.equal(misses, model, `bridge k=${k}`);
  }
}

function stateWalk(rand, vars, d, n) {
  const s = Array.from({ length: vars }, () => Math.floor(rand() * d));
  const walk = [];
  for (let t = 0; t < n; t++) {
    s[Math.floor(rand() * vars)] = Math.floor(rand() * d);
    walk.push(s.slice());
  }
  return walk;
}

{
  const rand = rng(0x7a11);
  let enumerated = 0;
  const all = states(3, 2);
  for (const tree of trees(3, 2, 2)) {
    enumerated++;
    checkUniqueness(tree, all);
    checkBridge(tree, stateWalk(rand, 3, 2, 64));
  }
  const sampled = quick ? 2000 : 20000;
  for (let i = 0; i < sampled; i++) {
    const vars = 3 + Math.floor(rand() * 3);
    const d = 2 + Math.floor(rand() * 2);
    const tree = randomTree(rand, vars, d, 4);
    checkUniqueness(tree, states(vars, d));
    checkBridge(tree, stateWalk(rand, vars, d, 128));
  }
  results.traceSemantics = { enumeratedTrees: enumerated, enumeratedSpace: "3 vars, domain 2, depth ≤ 2", sampledTrees: sampled, sampledSpace: "3–5 vars, domain 2–3, depth ≤ 4" };
}

// ------------------------------------------------ layer 2: competitive surface

const N = quick ? 4000 : 20000;
function workload(name, rand) {
  const pick = (n) => Math.floor(rand() * n);
  const seq = [];
  switch (name) {
    case "toggle-2":
    case "cycle-3":
    case "cycle-4":
    case "cycle-5":
    case "cycle-9": {
      const p = Number(name.split("-")[1]);
      for (let t = 0; t < N; t++) seq.push(t % p);
      break;
    }
    case "uniform-8":
    case "uniform-32": {
      const p = Number(name.split("-")[1]);
      for (let t = 0; t < N; t++) seq.push(pick(p));
      break;
    }
    case "zipf-32": {
      const w = Array.from({ length: 32 }, (_, i) => 1 / (i + 1) ** 1.2);
      const total = w.reduce((a, b) => a + b);
      for (let t = 0; t < N; t++) {
        let x = rand() * total;
        let i = 0;
        while ((x -= w[i]) > 0) i++;
        seq.push(i);
      }
      break;
    }
    case "hot-cold": // 90% from 2 hot runs, 10% from 30 cold ones
      for (let t = 0; t < N; t++) seq.push(rand() < 0.9 ? pick(2) : 2 + pick(30));
      break;
    case "bursty": // runs of one identity, mean length 8, over 16
      for (let cur = pick(16); seq.length < N; ) {
        seq.push(cur);
        if (rand() < 1 / 8) cur = pick(16);
      }
      break;
    case "markov-16": // stay 0.5, neighbour 0.4, jump 0.1
      for (let cur = 0; seq.length < N; ) {
        seq.push(cur);
        const u = rand();
        if (u < 0.5) continue;
        cur = u < 0.7 ? (cur + 1) % 16 : u < 0.9 ? (cur + 15) % 16 : pick(16);
      }
      break;
    case "branch-return": // A X A Y A Z ...: a home run between excursions to 8 others
      for (let t = 0; t < N; t++) seq.push(t % 2 === 0 ? 0 : 1 + pick(8));
      break;
    case "dynamic-trace": { // run identities of a random decision tree on a state walk
      const tree = randomTree(rand, 6, 2, 5);
      const intern = new Map();
      for (const s of stateWalk(rand, 6, 2, N)) {
        const id = ident(runTree(tree, s));
        seq.push(intern.get(id) ?? (intern.set(id, intern.size), intern.size - 1));
      }
      break;
    }
    default:
      throw new Error(name);
  }
  return seq;
}

const workloads = ["toggle-2", "cycle-3", "cycle-4", "cycle-5", "cycle-9", "uniform-8", "uniform-32", "zipf-32", "hot-cold", "bursty", "markov-16", "branch-return", "dynamic-trace"];
const policies = [
  ["LAST1", (s) => last1(s)],
  ["OPT1", (s) => belady(s, 1)],
  ["LRU2", (s) => lru(s, 2)],
  ["OPT2", (s) => belady(s, 2)],
  ["LRU4", (s) => lru(s, 4)],
  ["OPT4", (s) => belady(s, 4)],
  ["LRU8", (s) => lru(s, 8)],
  ["OPT8", (s) => belady(s, 8)],
  ["MEMO∞", (s) => memo(s)],
];
results.surface = workloads.map((name, i) => {
  const seq = workload(name, rng(1000 + i));
  const misses = Object.fromEntries(policies.map(([p, f]) => [p, f(seq)]));
  return { workload: name, n: seq.length, distinct: new Set(seq).size, misses };
});

// ------------------------------------------------------------------ report

console.log(`subject ${results.subject}; ${process.version}${quick ? "; quick" : ""}\n`);
console.log("A2, exhaustive (every sequence over the alphabet, lengths 1..L):\n");
console.log("| alphabet | L | sequences | max LAST1/OPT1 | witness | max LRU-k/OPT-k |");
console.log("| ---: | ---: | ---: | ---: | --- | --- |");
for (const e of exhaustive)
  console.log(`| ${e.alphabet} | ${e.maxLength} | ${e.sequences} | ${e.maxLast1OverOpt1.toFixed(3)} | ${e.witness.seq.join("")} (${e.witness.last1}/${e.witness.opt1}) | ${Object.entries(e.maxLruOverOpt).map(([k, v]) => `k=${k}: ${v.toFixed(3)}`).join(", ") || "—"} |`);
console.log("\nToggle: " + results.toggle.map((t) => `n=${t.n} ${t.last1}/${t.opt1} = ${t.ratio.toFixed(4)}`).join("; "));
const ts = results.traceSemantics;
console.log(`\nTrace semantics: uniqueness and validation = identity hold for ${ts.enumeratedTrees} enumerated trees (${ts.enumeratedSpace}) and ${ts.sampledTrees} sampled (${ts.sampledSpace}).\n`);
console.log(`Competitive surface, R = LAST1 misses / policy misses (n = ${N}):\n`);
console.log(`| workload | distinct | LAST1 calls/request | ${policies.slice(1).map(([p]) => p).join(" | ")} |`);
console.log(`| --- | ---: | ---: | ${policies.slice(1).map(() => "---:").join(" | ")} |`);
for (const r of results.surface) {
  const l = r.misses.LAST1;
  console.log(`| ${r.workload} | ${r.distinct} | ${(l / r.n).toFixed(3)} | ${policies.slice(1).map(([p]) => (l / r.misses[p]).toFixed(2)).join(" | ")} |`);
}

if (process.argv.includes("--write")) {
  const out = path.join(import.meta.dirname, "ALIEN-TRACE-BOUND-RESULTS.json");
  writeFileSync(out, JSON.stringify(results, null, 2) + "\n");
  console.log(`\nwrote ${out}`);
}
