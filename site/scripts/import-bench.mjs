// Turns the artifacts of a Benchmark CI run into the site's data file. Nothing is typed by hand:
//
//   gh run download <run id> -D <dir> -p "scenarios-*" -p "scaling-*"
//   node site/scripts/import-bench.mjs <dir>
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const dir = process.argv[2];
if (!dir) throw new Error("usage: node import-bench.mjs <artifact dir>");
const reports = (prefix) => readdirSync(dir)
  .filter((name) => name.startsWith(prefix) && name !== "scaling-report")
  .map((name) => JSON.parse(readFileSync(path.join(dir, name, `${name}.json`), "utf8")));
const round = (x, digits = 3) => Number(x.toPrecision(digits + 1));

const scenarios = reports("scenarios-");
const scaling = reports("scaling-");
const envs = [...scenarios, ...scaling].map((r) => r.env);
const [env] = envs;
for (const e of envs) {
  if (e.run !== env.run || e.manifest.quant.commit !== env.manifest.quant.commit) throw new Error("artifacts of different runs");
  if (e.manifest.quant.dirty || e.protocol !== env.protocol) throw new Error("not a clean, single-protocol run");
}
const out = {
  run: env.run,
  version: env.manifest.quant.version,
  commit: env.manifest.quant.commit.slice(0, 7),
  node: env.node,
  rounds: env.rounds,
  protocol: env.protocol,
  alien: env.manifest.alien.version,
  reflex: env.manifest.reflex.commit.slice(0, 7),
  cpus: [...new Set(scenarios.map((r) => r.env.cpu))].length,
  scenarios: scenarios.flatMap((r) => r.rows).map((row) => {
    // Median of the within-round time ratios and its 95 % interval, as the report prints them.
    const pick = (rival) => { const c = row.comparisons[rival]; return [c.median, ...c.ci95].map((x) => round(x)); };
    return { id: row.id, note: row.note, ns: ["quant", "reflex", "alien"].map((k) => round(row[k].median)), reflex: pick("reflex"), alien: pick("alien") };
  }).sort((a, b) => a.id.localeCompare(b.id)),
  scaling: {},
};
for (const row of scaling.flatMap((r) => r.rows)) {
  const [family, n] = row.id.split("@");
  (out.scaling[family] ??= { note: row.note, points: [] }).points.push([Number(n), ...["quant", "reflex", "alien"].map((k) => round(row[k].median))]);
}
for (const f of Object.values(out.scaling)) f.points.sort((a, b) => a[0] - b[0]);
writeFileSync(path.resolve(import.meta.dirname, "../src/bench.json"), JSON.stringify(out, null, 1) + "\n");
console.log(`run ${out.run}: reflex-quant ${out.version} (${out.commit}), ${out.scenarios.length} scenarios, ${Object.keys(out.scaling).length} scaling families`);
