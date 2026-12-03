// Report for the interpreter-lever study.
//
//   node bench/interp/analyze.mjs [directory with <mode>.jsonl and <mode>.env.json]
//
// Per mode, a variant's ratio in a cell is its ns/step over base's in the same
// round (paired, same runner); the cell value is the median over rounds. The
// summary is the geometric mean of a variant's cell medians, with a 95%
// interval from a whole-round bootstrap (rounds are resampled jointly for all
// cells of a mode). aa is a byte-identical copy of base: its row is the noise
// floor of the same cells.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const dir = path.resolve(process.argv[2] ?? path.join(import.meta.dirname, "../../.cache/interp/results"));
const ORDER = ["v8-ignition", "v8-sparkplug", "v8-maglev", "v8-full", "sm-interp", "sm-blinterp", "sm-baseline",
  "sm-full", "jsc-llint", "jsc-baseline", "jsc-dfg", "jsc-full", "qjs", "hermes", "xs"];
const files = readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith(".jsonl"));
const rows = files.flatMap((f) => readFileSync(path.join(dir, f), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)));
const envs = Object.fromEntries(readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith(".env.json"))
  .map((f) => { const e = JSON.parse(readFileSync(path.join(dir, f), "utf8")); return [e.mode, e]; }));
const modes = [...new Set(rows.map((r) => r.mode))].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
const keys = [...new Set(rows.map((r) => r.key))];
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const geo = (xs) => Math.exp(xs.reduce((a, x) => a + Math.log(x), 0) / xs.length);

// mode -> key -> round -> variant -> ns
const table = new Map();
for (const r of rows) {
  if (r.error || !(r.nsPerStep > 0)) continue;
  const byKey = table.get(r.mode) ?? table.set(r.mode, new Map()).get(r.mode);
  const byRound = byKey.get(r.key) ?? byKey.set(r.key, new Map()).get(r.key);
  const cell = byRound.get(r.round) ?? byRound.set(r.round, {}).get(r.round);
  cell[r.variant] = r.nsPerStep;
}
const ratioByRound = (mode, key, variant) => {
  const out = new Map();
  for (const [round, cell] of table.get(mode)?.get(key) ?? []) {
    if (cell.base && cell[variant]) out.set(round, cell[variant] / cell.base);
  }
  return out;
};
const variantsOf = (key) => [...new Set(rows.filter((r) => r.key === key).map((r) => r.variant))].filter((v) => v !== "base");

const lines = [];
lines.push(`# Interpreter levers: ${rows.length} processes, ${rows.filter((r) => r.error).length} errors`, "");
lines.push("Ratio = variant / base, same round and runner; median over rounds; < 1 is faster.", "");
lines.push("| mode | engine | version | CPU | rounds |", "|---|---|---|---|---:|");
for (const m of modes) {
  const e = envs[m] ?? {};
  const jsvu = e.jsvu && e.engine !== "node" ? Object.entries(e.jsvu).filter(([k]) => !["os", "engines", "versions"].includes(k)).map(([k, v]) => `${k} ${v}`).join(", ") : "";
  lines.push(`| ${m} | ${e.engine ?? "?"} | ${e.engine === "node" ? `Node ${e.node}, V8 ${e.v8}` : jsvu || e.cmd} | ${e.cpu ?? "?"} | ${e.rounds ?? "?"} |`);
}

// Summary: geomean of cell medians per variant and mode, with bootstrap interval.
let seed = 0x9e3779b9;
const rand = () => ((seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0) / 4294967296);
const allVariants = [...new Set(rows.map((r) => r.variant))].filter((v) => v !== "base");
lines.push("", "## Summary: geomean over the variant's cells [95% whole-round bootstrap]", "");
lines.push(`| variant | ${modes.join(" | ")} |`, `|---|${modes.map(() => "---:").join("|")}|`);
for (const v of allVariants) {
  const cells = modes.map((m) => {
    const maps = keys.map((k) => ratioByRound(m, k, v)).filter((mp) => mp.size > 0);
    if (!maps.length) return "–";
    const point = geo(maps.map((mp) => median([...mp.values()])));
    const roundsAll = [...new Set(maps.flatMap((mp) => [...mp.keys()]))];
    const boots = [];
    for (let b = 0; b < 2000; b++) {
      const draw = roundsAll.map(() => roundsAll[Math.floor(rand() * roundsAll.length)]);
      const meds = maps.map((mp) => draw.filter((d) => mp.has(d)).map((d) => mp.get(d))).filter((xs) => xs.length).map(median);
      if (meds.length) boots.push(geo(meds));
    }
    boots.sort((a, b) => a - b);
    const lo = boots[Math.floor(0.025 * boots.length)];
    const hi = boots[Math.min(boots.length - 1, Math.floor(0.975 * boots.length))];
    return `${point.toFixed(3)} [${lo.toFixed(2)}, ${hi.toFixed(2)}] (${maps.length})`;
  });
  lines.push(`| ${v} | ${cells.join(" | ")} |`);
}

// Every cell.
lines.push("", "## Cells: median ratio [min–max over rounds]; base row is ns/step", "");
lines.push(`| cell | variant | ${modes.join(" | ")} |`, `|---|---|${modes.map(() => "---:").join("|")}|`);
for (const key of keys) {
  const base = modes.map((m) => {
    const ns = [...(table.get(m)?.get(key) ?? new Map()).values()].map((c) => c.base).filter(Boolean);
    return ns.length ? median(ns).toFixed(0) : "–";
  });
  lines.push(`| ${key} | base ns | ${base.join(" | ")} |`);
  for (const v of variantsOf(key)) {
    lines.push(`| | ${v} | ${modes.map((m) => {
      const xs = [...ratioByRound(m, key, v).values()];
      return xs.length ? `${median(xs).toFixed(3)} [${Math.min(...xs).toFixed(2)}–${Math.max(...xs).toFixed(2)}]` : "–";
    }).join(" | ")} |`);
  }
}
const verifyNotes = modes.flatMap((m) => {
  const f = path.join(dir, `${m}.verify.json`);
  if (!existsSync(f)) return [];
  return JSON.parse(readFileSync(f, "utf8")).filter((v) => v.dropped.length).map((v) => `- ${m} ${v.key}: dropped ${v.dropped.join(", ")}`);
});
if (verifyNotes.length) lines.push("", "## Checksum mismatches (left out of timing)", "", ...verifyNotes);
console.log(lines.join("\n"));
