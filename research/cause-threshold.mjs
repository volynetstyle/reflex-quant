// Where the causal certificate pays, by in-degree: stats builds of this
// kernel that record a cause only for nodes with d >= K, counted on every
// bench suite. A node without a cause takes the ordered walk, so results,
// runs, marks and reads must not move; checks show what the certificate
// saves at each degree, looks and stores what its bookkeeping costs.
//
//   node research/cause-threshold.mjs [K ...]     (default 2 3 4 5 6 8 16 64 inf)
//   node research/cause-threshold.mjs --degree
//        one node of in-degree d with one cut-off cause at each position:
//        checks per validation with a certificate (K = 2) and without
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { suites } from "../bench/suites.mjs";

const root = path.resolve(import.meta.dirname, "..");
const src = path.join(root, "src");
const out = path.join(root, ".cache/cause-threshold");
mkdirSync(out, { recursive: true });
const esbuild = createRequire(path.join(root, "package.json"))("esbuild");
const GUARD = "(f & Flag.Pending) === 0 &&\n          (e.nextDep !== null || e.prevDep !== null)";

async function build(K) {
  const name = `k${K}`;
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
  const limit = K === Infinity ? "Infinity" : String(K);
  await esbuild.build({
    entryPoints: [entry], bundle: true, format: "esm", platform: "neutral", target: "es2022", outfile: file, logLevel: "warning",
    define: { __STATS__: "true", __DEV__: "false" },
    plugins: [{
      name: "cause-threshold",
      setup(b) {
        b.onLoad({ filter: /kernel\.ts$/ }, (a) => {
          const t = readFileSync(a.path, "utf8");
          if (t.split(GUARD).length !== 2) throw new Error("first-mark guard not found once");
          const i = t.indexOf("function mark(first: Edge): void {");
          const j = t.indexOf("export function read(", i);
          const bump = (k) => `stats.${k} = (stats.${k} | 0) + 1`;
          const body = t.slice(i, j)
            .replace(GUARD, `(f & Flag.Pending) === 0 &&\n          atLeast(n, ${limit})`)
            .replaceAll("n.witness = e;", "@STORE@")
            .replaceAll("n.witness", `(${bump("looks")}, n.witness)`)
            .replaceAll("@STORE@", `{ ${bump("stores")}; n.witness = e; }`);
          const helper = `\nfunction atLeast(n: Node, k: number): boolean {\n  let d = 0;\n  for (let e = n.firstDep; e !== null && d < k; e = e.nextDep) d++;\n  return d >= k;\n}\n`;
          return { contents: t.slice(0, i) + body + t.slice(j) + helper, loader: "ts" };
        });
      },
    }],
  });
  return import(pathToFileURL(file).href);
}

if (process.argv.includes("--degree")) {
  const [[, cert], [, none]] = [[2, await build(2)], [Infinity, await build(Infinity)]];
  // d - 1 signals and one computed cause c at position p; c reads x and cuts
  // off. "pending": the write reaches c, so the walk resolves it. "settled":
  // another demand resolved c first.
  function run(api, d, p, settledFirst) {
    const x = api.signal(0);
    const c = api.computed(() => (api.readSignal(x) >= 0 ? 1 : 0));
    const other = api.computed(() => api.compute(c));
    const pads = Array.from({ length: d - 1 }, (_, i) => api.signal(i));
    const n = api.computed(() => {
      let s = 0;
      for (let i = 0, j = 0; i < d; i++) s += i === p ? api.compute(c) : api.readSignal(pads[j++]);
      return s;
    });
    api.compute(n); api.compute(other);
    const before = { checks: api.stats.checks, looks: api.stats.looks ?? 0, stores: api.stats.stores ?? 0 };
    const N = 64;
    for (let i = 1; i <= N; i++) {
      api.set(x, i);
      if (settledFirst) api.compute(other);
      api.compute(n);
    }
    return ["checks", "looks", "stores"].map((k) => ((api.stats[k] ?? 0) - before[k]) / N);
  }
  console.log("checks per validation of n (cause cuts off); certificate / ordered walk");
  console.log("d".padStart(3), "cause".padEnd(8), "pending".padStart(16), "settled".padStart(16), " cause looks per wave");
  for (const d of [2, 3, 4, 5, 6, 8, 16]) {
    for (const [label, p] of [["first", 0], ["middle", d >> 1], ["last", d - 1]]) {
      if (d === 2 && label === "middle") continue;
      const a = run(cert, d, p, false), b = run(none, d, p, false);
      const sa = run(cert, d, p, true), sb = run(none, d, p, true);
      console.log(String(d).padStart(3), label.padEnd(8), `${a[0]} / ${b[0]}`.padStart(16), `${sa[0]} / ${sb[0]}`.padStart(16), ` ${a[1]}`);
    }
  }
  process.exit();
}

const Ks = process.argv.length > 2 ? process.argv.slice(2).map((k) => (k === "inf" ? Infinity : Number(k))) : [2, 3, 4, 5, 6, 8, 16, 64, Infinity];
const kernels = [];
for (const K of Ks) kernels.push([K, await build(K)]);

const KEYS = ["runs", "marks", "checks", "reads", "stores", "looks"];
const STEPS = 256;
function measure(api, s) {
  const step = s.setup(api);
  for (let i = 1; i <= 64; i++) step(i);
  const before = Object.fromEntries(KEYS.map((k) => [k, api.stats[k] ?? 0]));
  let sum = 0;
  for (let i = 65; i < 65 + STEPS; i++) sum += Number(step(i));
  return { sum, ...Object.fromEntries(KEYS.map((k) => [k, ((api.stats[k] ?? 0) - before[k]) / STEPS])) };
}

const diffs = [];
const totals = Object.fromEntries(Ks.map((K) => [K, { checks: 0, looks: 0, stores: 0 }]));
const rows = [];
for (const [suite, list] of Object.entries(suites)) {
  if (suite === "cost" || suite === "alien-rs" || suite === "tradeoffs") continue;
  for (const s of list) {
    const r = kernels.map(([K, api]) => [K, measure(api, s)]);
    const ref = r[0][1];
    for (const [K, x] of r) {
      for (const k of ["sum", "runs", "marks", "reads"]) if (x[k] !== ref[k]) diffs.push(`${suite}/${s.id} K=${K} ${k} ${x[k]} (ref ${ref[k]})`);
      totals[K].checks += x.checks; totals[K].looks += x.looks; totals[K].stores += x.stores;
    }
    if (r.some(([, x]) => x.checks !== ref.checks)) rows.push([`${suite}/${s.id}`, r.map(([K, x]) => [K, x.checks, x.looks])]);
  }
}
console.log(`differences in result, runs, marks or reads: ${diffs.length}`);
for (const d of diffs.slice(0, 20)) console.log("  " + d);
console.log("\nper step, summed over all workloads:");
console.log("K".padEnd(6), "checks".padStart(12), "looks".padStart(12), "stores".padStart(10));
for (const K of Ks) console.log(String(K).padEnd(6), totals[K].checks.toFixed(1).padStart(12), totals[K].looks.toFixed(1).padStart(12), totals[K].stores.toFixed(1).padStart(10));
console.log(`\nworkloads whose checks depend on K (checks per step at K = ${Ks.join(", ")}):`);
for (const [id, r] of rows) console.log("  " + id.padEnd(48), r.map(([, c]) => c.toFixed(1)).join("  "));
