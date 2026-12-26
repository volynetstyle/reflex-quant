// Scaling report: how ns/step grows with N, per family and runtime.
//
//   node bench/scaling-report.mjs <timing.json> [more.json ...] [--out <file.md>]
//
// Input: run.mjs output of the scaling suite (one file, or CI shards). For
// each family and runtime: ns/step at every N, ns per unit of N at the
// largest N, and the least-squares slope of log(ns) on log(N), so
//   ~0 constant, ~1 linear, ~2 quadratic.
// The slope compares growth across runtimes; absolute times are only
// comparable within one file (one runner).
import { readFileSync, writeFileSync } from "node:fs";
import { families as templates, SIZES } from "./scaling.mjs";

const args = process.argv.slice(2);
const outAt = args.indexOf("--out");
const out = outAt < 0 ? undefined : args[outAt + 1];
const complete = args.includes("--require-complete");
const files = args.filter((arg, i) => arg !== "--require-complete" && (outAt < 0 || (i !== outAt && i !== outAt + 1)));
if (files.length === 0) throw new Error("usage: scaling-report.mjs <timing.json> [...] [--out <file.md>]");

const byFamily = new Map();
let env;
const sources = [];
for (const file of files) {
  const data = JSON.parse(readFileSync(file, "utf8"));
  env ??= data.env;
  if (data.env?.invalid?.length) throw new Error(`${file}: failed verification cannot enter a scaling report`);
  if (data.env?.suite !== "scaling") throw new Error(`${file}: expected the scaling suite`);
  if (data.env.node !== env.node || data.env.protocol !== env.protocol || JSON.stringify(data.env.manifest) !== JSON.stringify(env.manifest) || String(data.env.timed) !== String(env.timed)) {
    throw new Error(`${file}: incompatible engine, protocol or build manifest`);
  }
  sources.push({ file, env: data.env });
  const main = data.env?.manifest?.["quant-main"]?.commit;
  if (main !== env?.manifest?.["quant-main"]?.commit) throw new Error(`inconsistent main baseline in ${file}`);
  for (const row of data.rows) {
    const [family, size] = row.id.split("@");
    const n = Number(size);
    if (!Number.isFinite(n) || templates[family] === undefined) throw new Error(`${file}: invalid scaling scenario ${row.id}`);
    const entry = byFamily.get(family) ?? { family, note: templates[family]?.note ?? row.note, points: [] };
    if (entry.source && entry.source !== file) throw new Error(`${family}: sizes from different runners/files cannot be fitted together`);
    entry.source = file;
    if (!Number.isSafeInteger(n) || n <= 0 || entry.points.some((point) => point.n === n)) throw new Error(`${file}: invalid or duplicate size ${row.id}`);
    for (const runtime of data.env.timed ?? ["quant", "reflex", "alien", ...(main ? ["quant-main"] : [])]) {
      if (!(row[runtime]?.median > 0) || !Number.isFinite(row[runtime].median)) throw new Error(`${file}: invalid timing ${row.id}/${runtime}`);
    }
    entry.points.push({
      n, quant: row.quant.median, reflex: row.reflex?.median, alien: row.alien?.median,
      "quant-main": row["quant-main"]?.median, mainRatio: row.mainComparison?.median,
    });
    byFamily.set(family, entry);
  }
}
if (complete) {
  for (const family of Object.keys(templates)) {
    const points = byFamily.get(family)?.points ?? [];
    if (SIZES.some((n) => !points.some((p) => p.n === n))) throw new Error(`${family}: incomplete scaling shard`);
  }
}

function slope(points, runtime) {
  const xs = points.map((p) => Math.log(p.n));
  const ys = points.map((p) => Math.log(p[runtime]));
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) ** 2;
  }
  return den === 0 ? NaN : num / den;
}

const fmt = (ns) => (ns >= 1e6 ? `${(ns / 1e6).toFixed(2)} ms` : ns >= 1e3 ? `${(ns / 1e3).toFixed(2)} µs` : `${ns.toFixed(1)} ns`);
const families = [...byFamily.values()].map((f) => ({ ...f, points: f.points.sort((a, b) => a.n - b.n) }));
if (families.length === 0 || families.some((f) => f.points.length < 2)) throw new Error("each scaling family needs at least two sizes to fit growth");
const sizes = [...new Set(families.flatMap((f) => f.points.map((p) => p.n)))].sort((a, b) => a - b);
const main = env?.manifest?.["quant-main"]?.commit;
const runtimes = env?.timed ?? (main ? ["quant", "quant-main", "reflex", "alien"] : ["quant", "reflex", "alien"]);
// A step of an A/B series times the two Quant builds only (run.mjs --pair).
const rivals = runtimes.filter((r) => r === "reflex" || r === "alien");
const columns = [
  ...runtimes.map((r) => `${r} slope`),
  ...runtimes.map((r) => `${r} ns/N`),
  ...(rivals.length !== 0 ? ["quant / best at max N"] : []),
];
if (main) columns.push("quant / main at max N (paired)");

const lines = [];
if (env) lines.push(`Node ${env.node} (V8 ${env.v8}); ${env.rounds} rounds; protocol ${env.protocol ?? "historical"}`, "");
lines.push("Runner provenance (absolute times are comparable only within one source file):", "",
  "| source | CPU | OS | rounds |", "| --- | --- | --- | ---: |",
  ...sources.map(({ file, env: source }) => `| ${file} | ${source.cpu} x${source.cores} | ${source.os} | ${source.rounds} |`), "",
  ...families.map((f) => `- ${f.family}: ${f.source}`), "");
if (main) lines.push(`Quant ${env.manifest.quant.commit} vs main ${main}.`, "");
lines.push(
  "Growth exponent: slope of log(ns/step) on log(N) (0 constant, 1 linear, 2 quadratic); ns per N at the largest N.",
  "Quant / best is a descriptive ratio of runtime medians, not a significance test or a cross-runner score.",
  "",
  `| family | ${columns.join(" | ")} |`,
  `| --- | ${columns.map(() => "---:").join(" | ")} |`,
);
for (const f of families) {
  const big = f.points.at(-1);
  const s = runtimes.map((r) => slope(f.points, r).toFixed(2));
  const perN = runtimes.map((r) => (big[r] / big.n).toFixed(2));
  const vsBest = rivals.length !== 0 ? [(big.quant / Math.min(...rivals.map((r) => big[r]))).toFixed(2)] : [];
  const cells = [f.family, ...s, ...perN, ...vsBest];
  if (main) cells.push(big.mainRatio.toFixed(3));
  lines.push(`| ${cells.join(" | ")} |`);
}
lines.push("", `ns/step per N (${runtimes.join(" / ")})`, "", `| family | ${sizes.map((n) => `N=${n}`).join(" | ")} |`, `| --- | ${sizes.map(() => "---:").join(" | ")} |`);
for (const f of families) {
  const cells = sizes.map((n) => {
    const p = f.points.find((x) => x.n === n);
    return p ? runtimes.map((r) => fmt(p[r])).join(" / ") : "";
  });
  lines.push(`| ${f.family} | ${cells.join(" | ")} |`);
}
lines.push("", "Families:", "", ...families.map((f) => `- ${f.family}: ${f.note}`));

const table = lines.join("\n");
if (out) writeFileSync(out, table + "\n");
console.log(table);
