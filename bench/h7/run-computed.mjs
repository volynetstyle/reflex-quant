// H7 phase 2, computed-source frontier: alien-next, its force-parent control
// (the parent runs without checkDirty; children keep their semantics), and
// Quant. Topology and cases: bench/h7/worker-computed.mjs.
//
//   node bench/h7/build.mjs && node bench/h7/run-computed.mjs [--rounds 5] [--quick] [--grid child] [--out file.json]
//
// --grid child: the child-cost probe. Revert only, parent payload 0, child
// payload qc ∈ {0, 64, 128, 256, 1024, 4096}, d ∈ {8, 64, 1024}: where does skipping
// the child (Alien) start to pay for the dearer value proof?
//
// 1. Verify, with counting builds, every cell: equal results on all three
//    runtimes, and the parent calls, child calls and validation edges the
//    mechanisms predict. Alien-next is also checked through a public effect
//    (A→B→A in one batch): its calls must equal those under `hold`.
// 2. Time every cell: one fresh process per runtime, cell and round; cells
//    shuffled per round, runtime order rotated. Ratios are paired per round.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import path from "node:path";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const quick = args.includes("--quick");
const childGrid = option("--grid", "") === "child";
const rounds = Number(option("--rounds", quick ? 3 : 5));
const root = path.resolve(import.meta.dirname, "../..");
const dir = path.join(root, ".cache/h7");
const outFile = path.resolve(option("--out", path.join(dir, childGrid ? "results-child.json" : "results-computed.json")));
const manifest = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8"));

// d: both regimes (d <= 8, d >= 64) and the wide end. q: the parent payload;
// q = 16384 is dropped, as at q = 1024 the payload already dominates every
// ratio (phase 1) and it made a run cost hours. In cutoff and revert neither
// alien-next nor Quant runs the parent (checked by the counts below), so q
// enters there only through the force-parent control.
const ds = childGrid ? [8, 64, 1024] : quick ? [8, 256, 4096] : [1, 8, 64, 1024, 4096];
const qs = childGrid ? [0] : quick ? [0, 1024] : [0, 64, 1024];
const qcs = childGrid ? [0, 64, 128, 256, 1024, 4096] : [0];
const cases = childGrid ? ["revert"] : ["change-first", "change-middle", "change-last", "cutoff", "revert"];
const runtimes = ["alien-next", "alien-force-parent", "quant"];
const cells = [];
for (const d of ds)
  for (const kase of cases) {
    if (d === 1 && (kase === "change-middle" || kase === "change-last")) continue; // one position
    for (const q of qs) for (const qc of qcs) cells.push({ d, kase, q, qc });
  }

const worker = (bundle, c, extra = []) =>
  JSON.parse(execFileSync(process.execPath, [path.join(root, "bench/h7/worker-computed.mjs"), path.join(dir, bundle), String(c.d), c.kase, String(c.q), ...(c.qc ? ["--qc", String(c.qc)] : []), ...extra], { encoding: "utf8", timeout: 120_000 }).trim());

// ------------------------------------------------------------------ verify
const pos = (c) => (c.kase === "change-first" ? 0 : c.kase === "change-middle" ? c.d >> 1 : c.d - 1);
// [parent calls, child calls, validation edges] per lane and step
function expected(rt, c) {
  const change = c.kase.startsWith("change");
  if (rt === "alien-next") return change ? [1, 1, pos(c) + 2] : c.kase === "cutoff" ? [0, 1, c.d + 1] : [0, 0, c.d + 1];
  if (rt === "alien-force-parent") return [1, c.kase === "revert" ? 0 : 1, 1];
  return change ? [1, 1, pos(c) + 1] : [0, 1, c.d];
}
const verified = [];
for (const c of cells) {
  if (c.q !== qs[0]) continue; // counts do not depend on the payload
  const r = Object.fromEntries(runtimes.map((rt) => [rt, worker(`${rt}-stats`, c, ["--verify"])]));
  assert.equal(new Set(runtimes.map((rt) => r[rt].checksum)).size, 1, `results differ at ${JSON.stringify(c)}`);
  for (const rt of runtimes) {
    const got = [r[rt].parentPerLaneStep, r[rt].childPerLaneStep, r[rt].edgesPerLaneStep];
    assert.deepEqual(got, expected(rt, c), `${rt} counts at ${JSON.stringify(c)}`);
  }
  const pub = worker("alien-next-stats", c, ["--verify", "--effect"]);
  assert.deepEqual([pub.parentPerLaneStep, pub.childPerLaneStep], [r["alien-next"].parentPerLaneStep, r["alien-next"].childPerLaneStep], "public effect calls = hold calls");
  verified.push({ ...c, counts: Object.fromEntries(runtimes.map((rt) => [rt, { parent: r[rt].parentPerLaneStep, child: r[rt].childPerLaneStep, edges: r[rt].edgesPerLaneStep }])), publicEffect: { parent: pub.parentPerLaneStep, child: pub.childPerLaneStep, edges: pub.edgesPerLaneStep } });
}
console.log(`verified ${verified.length} cells (counts and results)`);

// ------------------------------------------------------------------ timing
let seed = 0x4837;
const rand = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32);
const samples = [];
for (let round = 0; round < rounds; round++) {
  const order = cells.map((c, i) => [rand(), i]).sort((a, b) => a[0] - b[0]).map(([, i]) => cells[i]);
  order.forEach((c, k) => {
    const rot = (round + k) % runtimes.length;
    for (const rt of [...runtimes.slice(rot), ...runtimes.slice(0, rot)]) samples.push({ round, ...worker(rt, c) });
  });
  console.log(`round ${round + 1}/${rounds}`);
}

// ----------------------------------------------------------------- summary
const med = (a) => {
  const s = a.slice().sort((x, y) => x - y);
  return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const key = (c) => `${c.d}|${c.kase}|${c.q}|${c.qc}`;
const by = new Map();
for (const s of samples) {
  const k = key(s);
  if (!by.has(k)) by.set(k, {});
  ((by.get(k)[s.runtime] ??= []))[s.round] = s;
}
const summary = cells.map((c) => {
  const g = by.get(key(c));
  const m = (rt, f) => med(g[rt].map((s) => s[f]));
  const ratio = (a, b, f) => med(g[a].map((s, i) => s[f] / g[b][i][f]));
  return {
    ...c,
    payloadNs: m("quant", "payloadNs"),
    payloadChildNs: m("quant", "payloadChildNs"),
    e2e: Object.fromEntries(runtimes.map((rt) => [rt, m(rt, "e2eNs")])),
    mutation: Object.fromEntries(runtimes.map((rt) => [rt, m(rt, "mutationNs")])),
    demand: Object.fromEntries(runtimes.map((rt) => [rt, m(rt, "demandNs")])),
    nextOverForce: ratio("alien-next", "alien-force-parent", "e2eNs"),
    nextOverQuant: ratio("alien-next", "quant", "e2eNs"),
    forceOverQuant: ratio("alien-force-parent", "quant", "e2eNs"),
  };
});

mkdirSync(path.dirname(outFile), { recursive: true });
writeFileSync(outFile, JSON.stringify({
  cpu: cpus()[0].model, node: process.version, v8: process.versions.v8, rounds, manifest, verified, summary, samples,
}, null, 2) + "\n");

const f = (x) => (x >= 1000 ? `${(x / 1000).toFixed(2)} µs` : `${x.toFixed(0)} ns`);
console.log(`\n${cpus()[0].model}, ${process.version}, ${rounds} rounds. End-to-end per demand (mutation + demand), medians; ratios paired per round.\n`);
console.log("| d | case | q | qc | payload | next | force | quant | next/force | next/quant | force/quant |");
console.log("| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
for (const s of summary)
  console.log(`| ${s.d} | ${s.kase} | ${s.q} | ${s.qc} | ${f(s.qc ? s.payloadChildNs : s.payloadNs)} | ${f(s.e2e["alien-next"])} | ${f(s.e2e["alien-force-parent"])} | ${f(s.e2e.quant)} | ${s.nextOverForce.toFixed(3)} | ${s.nextOverQuant.toFixed(3)} | ${s.forceOverQuant.toFixed(3)} |`);
console.log(`\nwrote ${outFile}`);
