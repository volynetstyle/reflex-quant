// Which first marks should keep a cause: eligibility policies on this kernel,
// counted on every bench suite and on a synthetic d = 3 node.
//
//   A  d >= 3                     (the kernel's own rule)
//   B  d >= 4
//   C  d >= 4, or d = 3 with the cause last
//   -  no cause at all
//
// Per policy: checks, cause looks and stores per step. For A, by in-degree:
// causes kept, causes used by `advance`, and for d = 3 the cause's position
// and whether it was already settled when `advance` took it. Results, runs,
// marks and reads must not move.
//
//   node research/cause-eligibility.mjs
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { suites } from "../bench/suites.mjs";

const root = path.resolve(import.meta.dirname, "..");
const src = path.join(root, "src");
const out = path.join(root, ".cache/cause-eligibility");
mkdirSync(out, { recursive: true });
const esbuild = createRequire(path.join(root, "package.json"))("esbuild");

const GUARD = `before !== null
            ? after !== null || before.prevDep !== null
            : after !== null && after.nextDep !== null`;
const CERT = `    w !== null &&
    w.to === n &&
    (n.flags & (Flag.Pending | Flag.Uncertified)) === 0
  ) {`;
const RULES = {
  A: "d >= 3",
  B: "d >= 4",
  C: "d >= 4 || (d === 3 && e.nextDep === null)",
  none: "false",
};

async function build(name) {
  const entry = path.join(out, `${name}.entry.mjs`);
  const index = JSON.stringify(path.join(src, "index.ts"));
  writeFileSync(
    entry,
    `export { signal, computed, effect, set, batch, dispose } from ${index};\n` +
      `import { read } from ${index};\n` +
      `export const readSignal = read; export const compute = read;\n` +
      `export { stats } from ${JSON.stringify(path.join(src, "kernel.ts"))};\n`,
  );
  const file = path.join(out, `${name}.mjs`);
  const helpers = `
function degree(n: Node): number {
  let d = 0;
  for (let x = n.firstDep; x !== null && d < 64; x = x.nextDep) d++;
  return d;
}
function eligible(n: Node, e: Edge): boolean {
  const d = degree(n);
  const keep = ${RULES[name]};
  if (keep) {
    const s = stats as any;
    (s.kept ??= {})[d] = (s.kept[d] ?? 0) + 1;
    if (d === 3) {
      const at = e.prevDep === null ? "first" : e.nextDep === null ? "last" : "middle";
      (s.kept3 ??= {})[at] = (s.kept3[at] ?? 0) + 1;
    }
  }
  return keep;
}
function classify(n: Node, e: Edge, w: Edge | null): void {
  const s = stats as any;
  const d = degree(n);
  const kind = w === e ? "same" : w === null ? "store: null" : w.from === n ? "slot kept" : "store: other cause";
  const row = ((s.first ??= {})[d] ??= {});
  row[kind] = (row[kind] ?? 0) + 1;
}
function used(n: Node, w: Edge): void {
  const s = stats as any;
  const d = degree(n);
  (s.used ??= {})[d] = (s.used[d] ?? 0) + 1;
  if (d === 3) {
    const at = w.prevDep === null ? "first" : w.nextDep === null ? "last" : "middle";
    const key = at + (settled(w) ? ", settled" : ", pending");
    (s.used3 ??= {})[key] = (s.used3[key] ?? 0) + 1;
  }
}
`;
  await esbuild.build({
    entryPoints: [entry], bundle: true, format: "esm", platform: "neutral", target: "es2022", outfile: file, logLevel: "warning",
    define: { __STATS__: "true", __DEV__: "false" },
    plugins: [{
      name: "cause-eligibility",
      setup(b) {
        b.onLoad({ filter: /kernel\.ts$/ }, (a) => {
          let t = readFileSync(a.path, "utf8");
          for (const s of [GUARD, CERT]) if (t.split(s).length !== 2) throw new Error(`not found once: ${s.slice(0, 40)}`);
          const STORE = "if (w !== e && (w === null || w.to === n)) n.witness = e;";
          if (t.split(STORE).length !== 2) throw new Error("cause store not found once");
          t = t
            .replace(GUARD, "eligible(n, e)")
            .replace(CERT, `${CERT}\n    used(n, w);`)
            .replace(STORE, `classify(n, e, w);\n          ${STORE}`);
          const i = t.indexOf("function mark(first: Edge): void {");
          const j = t.indexOf("export function read(", i);
          const bump = (k) => `stats.${k} = (stats.${k} | 0) + 1`;
          const body = t.slice(i, j)
            .replaceAll("n.witness = e;", "@STORE@")
            .replaceAll("n.witness", `(${bump("looks")}, n.witness)`)
            .replaceAll("@STORE@", `{ ${bump("stores")}; n.witness = e; }`);
          return { contents: t.slice(0, i) + body + t.slice(j) + helpers, loader: "ts" };
        });
      },
    }],
  });
  return import(pathToFileURL(file).href);
}

const names = Object.keys(RULES);
const kernels = [];
for (const name of names) kernels.push([name, await build(name)]);

const KEYS = ["runs", "marks", "checks", "reads", "stores", "looks"];
const STEPS = 256;
const reset = (api) => { for (const k of ["kept", "kept3", "used", "used3", "first"]) api.stats[k] = {}; };
function measure(api, s, histograms) {
  const step = s.setup(api);
  for (let i = 1; i <= 64; i++) step(i);
  const before = Object.fromEntries(KEYS.map((k) => [k, api.stats[k] ?? 0]));
  reset(api);
  let sum = 0;
  for (let i = 65; i < 65 + STEPS; i++) sum += Number(step(i));
  for (const k of ["kept", "kept3", "used", "used3"])
    for (const [key, v] of Object.entries(api.stats[k] ?? {})) (histograms[k] ??= {})[key] = (histograms[k][key] ?? 0) + v / STEPS;
  for (const [d, row] of Object.entries(api.stats.first ?? {}))
    for (const [kind, v] of Object.entries(row)) {
      const h = ((histograms.first ??= {})[d] ??= {});
      h[kind] = (h[kind] ?? 0) + v / STEPS;
      if (s.id) ((histograms.byWorkload ??= {})[`${d} ${s.id}`] ??= {})[kind] = (histograms.byWorkload[`${d} ${s.id}`]?.[kind] ?? 0) + v / STEPS;
    }
  return { sum, ...Object.fromEntries(KEYS.map((k) => [k, ((api.stats[k] ?? 0) - before[k]) / STEPS])) };
}

const diffs = [];
const totals = Object.fromEntries(names.map((n) => [n, { checks: 0, looks: 0, stores: 0 }]));
const histograms = Object.fromEntries(names.map((n) => [n, {}]));
const rows = [];
for (const [suite, list] of Object.entries(suites)) {
  if (suite === "cost" || suite === "alien-rs" || suite === "tradeoffs") continue;
  for (const s of list) {
    const r = kernels.map(([n, api]) => [n, measure(api, s, histograms[n])]);
    const ref = r[0][1];
    for (const [n, x] of r) {
      for (const k of ["sum", "runs", "marks", "reads"]) if (x[k] !== ref[k]) diffs.push(`${suite}/${s.id} ${n} ${k} ${x[k]} (A ${ref[k]})`);
      totals[n].checks += x.checks; totals[n].looks += x.looks; totals[n].stores += x.stores;
    }
    if (r.some(([, x]) => x.checks !== ref.checks || x.looks !== ref.looks)) rows.push([`${suite}/${s.id}`, r.map(([, x]) => `${x.checks.toFixed(1)}/${x.looks.toFixed(1)}`)]);
  }
}
const fmt = (o) => JSON.stringify(Object.fromEntries(Object.entries(o ?? {}).map(([k, v]) => [k, Math.round(v * 10) / 10])));
console.log(`differences in result, runs, marks or reads: ${diffs.length}`);
for (const d of diffs.slice(0, 20)) console.log("  " + d);
console.log("\nper step, summed over all workloads:");
console.log("policy".padEnd(8), "checks".padStart(12), "looks".padStart(10), "stores".padStart(8));
for (const n of names) console.log(n.padEnd(8), totals[n].checks.toFixed(1).padStart(12), totals[n].looks.toFixed(1).padStart(10), totals[n].stores.toFixed(1).padStart(8));
console.log("\nA, per step over all workloads, by in-degree:");
console.log("  causes kept:", fmt(histograms.A.kept));
console.log("  causes used by advance:", fmt(histograms.A.used));
console.log("  d = 3 kept, by position:", fmt(histograms.A.kept3));
console.log("  d = 3 used, by position and state:", fmt(histograms.A.used3));
console.log("  first marks that keep a cause, by in-degree: witness already the marking edge, or what the store replaces:");
for (const [d, row] of Object.entries(histograms.A.first ?? {})) console.log(`    d = ${d}:`, fmt(row));
console.log("  the same, per workload, where a store happens:");
for (const [k, row] of Object.entries(histograms.A.byWorkload ?? {})) if (Object.keys(row).some((x) => x !== "same")) console.log(`    ${k}:`, fmt(row));
console.log("  topo.store-selectors:", fmt(histograms.A.byWorkload?.["5 topo.store-selectors"]));
console.log(`\nworkloads where a policy moves checks or looks (checks/looks per step: ${names.join(", ")}):`);
for (const [id, r] of rows) console.log("  " + id.padEnd(46), r.join("  "));

// One node with three sources and a cut-off cause at each position; the
// cause is pending (the walk resolves it) or settled by another demand.
console.log("\nd = 3, checks per validation (A / B / C / none):");
for (const [label, p] of [["first", 0], ["middle", 1], ["last", 2]]) {
  for (const settledFirst of [false, true]) {
    const cells = kernels.map(([, api]) => {
      const x = api.signal(0);
      const c = api.computed(() => (api.readSignal(x) >= 0 ? 1 : 0));
      const other = api.computed(() => api.compute(c));
      const pads = [api.signal(1), api.signal(2)];
      const n = api.computed(() => {
        let s = 0;
        for (let i = 0, j = 0; i < 3; i++) s += i === p ? api.compute(c) : api.readSignal(pads[j++]);
        return s;
      });
      api.compute(n); api.compute(other);
      const before = api.stats.checks;
      for (let i = 1; i <= 64; i++) { api.set(x, i); if (settledFirst) api.compute(other); api.compute(n); }
      return (api.stats.checks - before) / 64;
    });
    console.log(`  ${label.padEnd(7)} ${settledFirst ? "settled" : "pending"}  ${cells.join(" / ")}`);
  }
}
