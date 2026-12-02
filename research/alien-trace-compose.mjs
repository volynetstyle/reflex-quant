// A3: does LAST1's 2-competitiveness survive composition in a graph?
// research/ALIEN-TRACE-BOUND.md, section A3.
//
// Model. Signals hold the state. Each computed is a deterministic decision
// tree over its dependencies (signals or lower computeds), with results in
// {0, 1}. Each computed retains at most one run (trace + result). The root is
// demanded once per state. Demanding a computed: if it has a slot, validate
// its trace in read order, demanding each dependency, and stop at the first
// mismatch; if valid, answer from the slot. Otherwise call the getter
// (a miss). On a miss the policy admits the new run or keeps the old one
// (bypass). Within one request a computed's answer is memoized, so it is
// demanded at most once per state. This memo is transient: it never outlives
// the request and carries nothing between states.
//
// LAST admits every miss (Alien's trace model). OPT is the exact offline
// optimum over every admit/bypass choice, by dynamic programming over the
// joint slot contents of all computeds. Cost is getter calls over the graph.
//
//   node research/alien-trace-compose.mjs [--quick] [--write]
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const quick = process.argv.includes("--quick");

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

// ---------------------------------------------------------------- trees

/** Every decision tree of depth ≤ depth over `deps` (no rereads), binary values, results {0, 1}. */
function treesOver(deps, depth) {
  const out = [{ leaf: 0 }, { leaf: 1 }];
  if (depth === 0) return out;
  for (const d of deps) {
    const sub = treesOver(deps.filter((x) => x !== d), depth - 1);
    for (const a of sub) for (const b of sub) out.push({ dep: d, kids: [a, b] });
  }
  return out;
}

function randomTree(rand, deps, depth) {
  if (depth === 0 || deps.length === 0 || rand() < 0.15) return { leaf: rand() < 0.5 ? 0 : 1 };
  const d = deps[Math.floor(rand() * deps.length)];
  const rest = deps.filter((x) => x !== d);
  return { dep: d, kids: [randomTree(rand, rest, depth - 1), randomTree(rand, rest, depth - 1)] };
}

// ---------------------------------------------------------------- graph

// Node ids: signals 0..S-1, computeds S..S+C-1; the last computed is the root.
// A state is a bitmask of signal values.

/** Pure evaluation: each computed's current run, and the nodes on the root's current paths. */
function evaluate(g, state) {
  const runs = new Map();
  const value = (i) => {
    if (i < g.S) return (state >> i) & 1;
    if (runs.has(i)) return runs.get(i).result;
    const trace = [];
    let t = g.trees[i - g.S];
    while (t.leaf === undefined) {
      const x = value(t.dep);
      trace.push(t.dep, x);
      t = t.kids[x];
    }
    const run = { trace, result: t.leaf, key: trace.join(",") + "|" + t.leaf };
    runs.set(i, run);
    return run.result;
  };
  value(g.S + g.C - 1);
  return runs; // the keys are exactly the computeds on the current paths
}

/**
 * Serve one root request with slots `slots` and admission `admit(i)`.
 * Return the new slots, getter calls, and the computeds demanded.
 */
function serve(g, state, slots, admit) {
  const next = slots.slice();
  const memo = new Map();
  const demanded = new Set();
  let misses = 0;
  const demand = (i) => {
    if (i < g.S) return (state >> i) & 1;
    if (memo.has(i)) return memo.get(i);
    demanded.add(i);
    const k = i - g.S;
    const slot = slots[k];
    if (slot !== null) {
      let ok = true;
      for (let j = 0; j < slot.trace.length; j += 2) {
        if (demand(slot.trace[j]) !== slot.trace[j + 1]) {
          ok = false;
          break;
        }
      }
      if (ok) {
        memo.set(i, slot.result);
        return slot.result;
      }
    }
    misses++;
    const trace = [];
    let t = g.trees[k];
    while (t.leaf === undefined) {
      const x = demand(t.dep);
      trace.push(t.dep, x);
      t = t.kids[x];
    }
    if (admit(k)) next[k] = { trace, result: t.leaf, key: trace.join(",") + "|" + t.leaf };
    memo.set(i, t.leaf);
    return t.leaf;
  };
  demand(g.S + g.C - 1);
  return { slots: next, misses, demanded };
}

const slotKey = (slots) => slots.map((s) => (s === null ? "-" : s.key)).join(";");

/** LAST: simulate. Also return each computed's run-identity demand sequence. */
function runLast(g, seq) {
  let slots = new Array(g.C).fill(null);
  let misses = 0;
  const perNode = Array.from({ length: g.C }, () => []);
  for (const state of seq) {
    const runs = evaluate(g, state);
    const r = serve(g, state, slots, () => true);
    assert.deepEqual([...r.demanded].sort(), [...runs.keys()].sort(), "LAST demands exactly the current paths");
    for (const [i, run] of runs) perNode[i - g.S].push(run.key);
    slots = r.slots;
    misses += r.misses;
  }
  return { misses, perNode };
}

/** OPT: exact DP over joint slots; every miss may admit or bypass. Checks path independence. */
function runOpt(g, seq) {
  let dp = new Map([[slotKey(new Array(g.C).fill(null)), { slots: new Array(g.C).fill(null), cost: 0 }]]);
  for (const state of seq) {
    const pathSet = [...evaluate(g, state).keys()].sort().join();
    const nx = new Map();
    for (const { slots, cost } of dp.values()) {
      for (let mask = 0; mask < 1 << g.C; mask++) {
        const r = serve(g, state, slots, (k) => ((mask >> k) & 1) === 1);
        assert.equal([...r.demanded].sort().join(), pathSet, "every policy demands exactly the current paths");
        const key = slotKey(r.slots);
        const c = cost + r.misses;
        const o = nx.get(key);
        if (o === undefined || c < o.cost) nx.set(key, { slots: r.slots, cost: c });
      }
    }
    dp = nx;
  }
  return Math.min(...[...dp.values()].map((v) => v.cost));
}

// The one-node results from alien-trace-bound.mjs, on interned identities.
function last1(seq) {
  let slot;
  let m = 0;
  for (const r of seq) if (r !== slot) m++, (slot = r);
  return m;
}
function belady1(seq) {
  // OPT1 with bypass: on a miss keep whichever of {slot, current} is used sooner.
  const n = seq.length;
  const next = new Array(n);
  const seen = new Map();
  for (let t = n - 1; t >= 0; t--) {
    next[t] = seen.get(seq[t]) ?? Infinity;
    seen.set(seq[t], t);
  }
  let slot;
  let slotNext = -1;
  let m = 0;
  for (let t = 0; t < n; t++) {
    if (seq[t] === slot) {
      slotNext = next[t];
      continue;
    }
    m++;
    if (slot === undefined || next[t] < slotNext) (slot = seq[t]), (slotNext = next[t]);
  }
  return m;
}

// ---------------------------------------------------------------- shapes

// deps per computed, in node ids; signals a=0, b=1 (c=2 where present).
const shapes = {
  // root over signals: must reproduce A2
  "depth-1": { S: 2, deps: [[0, 1]] },
  // a,b -> c1 -> root, root also reads a, b: "read child; if 0 read a else read b"
  "chain-2": { S: 2, deps: [[0, 1], [2, 0, 1]] },
  "chain-3": { S: 2, deps: [[0, 1], [2, 0, 1], [3, 0, 1]] },
  // root reads c1 and c2, both over the same signals
  diamond: { S: 2, deps: [[0, 1], [0, 1], [2, 3, 0]] },
  // c1 shared by c2 and root; three signals
  "shared-3": { S: 3, deps: [[0, 1], [3, 1, 2], [3, 4, 2]] },
};

function* allSequences(states, maxLen) {
  for (let len = 1; len <= maxLen; len++) {
    const seq = new Array(len).fill(0);
    for (;;) {
      yield seq.slice();
      let i = len - 1;
      while (i >= 0 && seq[i] === states - 1) seq[i--] = 0;
      if (i < 0) break;
      seq[i]++;
    }
  }
}

function check(g, seq, joint, acc) {
  const last = runLast(g, seq);
  // Per-node decomposition: LAST is the sum of one-node LAST1 on exogenous sequences.
  let last1Sum = 0;
  let opt1Sum = 0;
  let nodes = 0;
  for (const s of last.perNode) {
    if (s.length === 0) continue;
    nodes++;
    last1Sum += last1(s);
    opt1Sum += belady1(s);
  }
  assert.equal(last.misses, last1Sum, "LAST = Σ LAST1 per node");
  const opt = joint ? runOpt(g, seq) : opt1Sum;
  if (joint) assert.equal(opt, opt1Sum, "joint OPT = Σ OPT1 per node");
  assert.ok(last.misses <= 2 * opt - nodes, `bound: LAST ${last.misses}, OPT ${opt}, nodes ${nodes}`);
  acc.cases++;
  if (joint) acc.joint++;
  const ratio = last.misses / opt;
  if (ratio > acc.max) {
    acc.max = ratio;
    acc.witness = { seq, last: last.misses, opt, nodes };
  }
}

const out = { shapes: {} };
const rand = rng(0xa3);
for (const [name, shape] of Object.entries(shapes)) {
  const states = 1 << shape.S;
  const acc = { cases: 0, joint: 0, max: 0, witness: null };
  const treeSets = shape.deps.map((deps) => treesOver(deps, 2));
  const combos = treeSets.reduce((n, t) => n * t.length, 1);
  const exhaustiveTrees = combos <= 30000;
  const iterate = function* () {
    if (exhaustiveTrees) {
      const pick = new Array(treeSets.length).fill(0);
      for (;;) {
        yield pick.map((p, i) => treeSets[i][p]);
        let i = pick.length - 1;
        while (i >= 0 && pick[i] === treeSets[i].length - 1) pick[i--] = 0;
        if (i < 0) return;
        pick[i]++;
      }
    } else {
      for (let n = 0; n < (quick ? 2000 : 20000); n++) yield shape.deps.map((deps) => randomTree(rand, deps, 3));
    }
  };
  const shortLen = shape.deps.length === 1 ? (quick ? 6 : 8) : quick || shape.S > 2 ? 3 : 4;
  const stride = quick ? 97 : 13; // joint DP on every stride-th case, spread over the corpus
  let n = 0;
  const joint = () => n++ % stride === 0;
  for (const trees of iterate()) {
    const g = { S: shape.S, C: shape.deps.length, trees };
    for (const seq of allSequences(states, shortLen)) check(g, seq, joint(), acc);
    for (let r = 0; r < 4; r++) {
      const seq = Array.from({ length: 12 }, () => Math.floor(rand() * states));
      check(g, seq, joint(), acc);
    }
    // alternation between two random states: the one-node worst case
    const x = Math.floor(rand() * states);
    const y = Math.floor(rand() * states);
    check(g, Array.from({ length: 11 }, (_, t) => (t % 2 ? y : x)), joint(), acc);
  }
  out.shapes[name] = {
    signals: shape.S,
    computeds: shape.deps.length,
    trees: exhaustiveTrees ? `all ${combos} combinations, depth ≤ 2` : `${quick ? 2000 : 20000} random, depth ≤ 3`,
    exhaustiveSequencesUpTo: shortLen,
    cases: acc.cases,
    jointDpCases: acc.joint,
    maxLastOverOpt: acc.max,
    witness: acc.witness,
  };
  console.log(`${name}: ${out.shapes[name].trees}; ${acc.cases} cases (${acc.joint} with joint DP); max LAST/OPT ${acc.max.toFixed(3)} (${acc.witness.last}/${acc.witness.opt}, ${acc.witness.nodes} nodes)`);
}

if (process.argv.includes("--write")) {
  const file = path.join(import.meta.dirname, "ALIEN-TRACE-BOUND-RESULTS.json");
  const results = JSON.parse(readFileSync(file, "utf8"));
  results.compose = out;
  writeFileSync(file, JSON.stringify(results, null, 2) + "\n");
  console.log(`added compose to ${file}`);
}
