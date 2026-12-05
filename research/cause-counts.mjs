// Cause bookkeeping in `mark`, counted on every bench suite with stats
// builds: witness looks, cause stores and AMBIGUOUS stores (or, where a
// second cause drops the first, those drops). A change to that
// bookkeeping may move these, never results, runs, marks, checks or reads.
//
//   node research/t1-counts.mjs <name>=<src dir> ...   (first is the reference)
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { suites } from "../bench/suites.mjs";

const root = path.resolve(import.meta.dirname, "..");
const out = path.join(root, ".cache/cause-counts");
mkdirSync(out, { recursive: true });
const esbuild = createRequire(path.join(root, "package.json"))("esbuild");

async function build(name, src) {
  const entry = path.join(out, `${name}.entry.mjs`);
  writeFileSync(
    entry,
    `export { signal, computed, effect, set, batch, dispose } from ${JSON.stringify(path.join(src, "index.ts"))};\n` +
      `import { read } from ${JSON.stringify(path.join(src, "index.ts"))};\n` +
      `export const name = ${JSON.stringify(name)}; export const readSignal = read; export const compute = read;\n` +
      `export { stats } from ${JSON.stringify(path.join(src, "kernel.ts"))};\n`,
  );
  const file = path.join(out, `${name}.mjs`);
  await esbuild.build({
    entryPoints: [entry], bundle: true, format: "esm", platform: "neutral", target: "es2022", outfile: file, logLevel: "warning",
    define: { __STATS__: "true", __DEV__: "false" },
    plugins: [{
      name: "cause-bookkeeping",
      setup(b) {
        b.onLoad({ filter: /kernel\.ts$/ }, (a) => {
          const t = readFileSync(a.path, "utf8");
          const i = t.indexOf("function mark(first: Edge): void {");
          const j = t.indexOf("export function read(", i);
          if (i < 0 || j < 0) throw new Error(`${name}: mark not found`);
          const bump = (k) => `stats.${k} = (stats.${k} | 0) + 1`;
          const body = t
            .slice(i, j)
            .replaceAll("n.witness = e;", "@STORE@")
            .replaceAll("n.witness = null;", "@DROP@")
            .replaceAll("n.witness", `(${bump("looks")}, n.witness)`)
            .replaceAll("@STORE@", `{ ${bump("stores")}; n.witness = e; }`)
            .replaceAll("@DROP@", `{ ${bump("ambiguous")}; n.witness = null; }`)
            .replaceAll("n.flags = f | Flag.Ambiguous;", `{ ${bump("ambiguous")}; n.flags = f | Flag.Ambiguous; }`);
          return { contents: t.slice(0, i) + body + t.slice(j), loader: "ts" };
        });
      },
    }],
  });
  return import(pathToFileURL(file).href);
}

const kernels = [];
for (const arg of process.argv.slice(2)) {
  const [name, src] = arg.split("=");
  kernels.push([name, await build(name, path.resolve(src))]);
}
const KEYS = ["runs", "marks", "checks", "reads", "stores", "looks", "ambiguous"];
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
const totals = Object.fromEntries(kernels.map(([n]) => [n, { stores: 0, looks: 0, ambiguous: 0 }]));
const perSuite = {};
let cells = 0;
for (const [suite, list] of Object.entries(suites)) {
  if (suite === "cost" || suite === "alien-rs" || suite === "tradeoffs") continue;
  for (const s of list) {
    const rows = kernels.map(([n, api]) => [n, measure(api, s)]);
    const [, ref] = rows[0];
    cells++;
    for (const [n, r] of rows) {
      totals[n].stores += r.stores;
      totals[n].looks += r.looks;
      totals[n].ambiguous += r.ambiguous;
      const k = `${suite}`;
      perSuite[k] ??= {};
      perSuite[k][n] = (perSuite[k][n] ?? 0) + r.looks;
      for (const k of ["sum", "runs", "marks", "checks", "reads"])
        if (r[k] !== ref[k]) diffs.push(`${suite}/${s.id} ${n}.${k} = ${r[k]} (ref ${ref[k]})`);
    }
  }
}
console.log(`${cells} workloads; differences in result, runs, marks, checks or reads: ${diffs.length}`);
for (const d of diffs.slice(0, 30)) console.log("  " + d);
console.log("cause stores and looks per step, summed over all workloads:", JSON.stringify(totals));
console.log("looks per suite:", JSON.stringify(perSuite));
const only = process.env.SHOW ? new RegExp(process.env.SHOW) : null;
if (only) for (const [suite, list] of Object.entries(suites)) for (const s of list) if (only.test(s.id)) console.log(s.id, kernels.map(([n, api]) => `${n}:${measure(api, s).looks.toFixed(1)}`).join(" "));
