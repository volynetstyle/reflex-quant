// Aggregate traces.json into the tables of APP-TRACES.md.
//   node research/app-traces/report.mjs [traces.json]
import { readFileSync } from "node:fs";
import path from "node:path";

const file = process.argv[2] ?? path.resolve(import.meta.dirname, "../../.cache/app-traces/traces.json");
const { results, census } = JSON.parse(readFileSync(file, "utf8"));

const hist = (xs) => {
  const m = new Map();
  for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
  return [...m].sort((a, b) => a[0] - b[0]).map(([k, v]) => `${k}:${v}`).join(" ");
};
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const pct = (a, b) => (b === 0 ? "—" : `${Math.round((100 * a) / b)}%`);

console.log("## Census (all live nodes seen, every run)\n");
for (const kind of ["producer", "computed", "watcher"]) {
  const ns = census.filter((n) => n.kind === kind);
  console.log(`- ${kind}: ${ns.length}; in-degree ${hist(ns.map((n) => n.in))}; out-degree ${hist(ns.map((n) => n.out))}`);
}
console.log(`- height: ${hist(census.map((n) => n.height))}\n`);

for (const r of results) {
  console.log(`## ${r.app}, ${r.rows} rows\n`);
  const groups = new Map();
  for (const w of r.windows) {
    const key = w.label.replace(/:\d+$/, "");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(w);
  }
  console.log("| interaction | n | writes | marks | woken watchers (d) | stale computeds: dirty / demanded / undemanded | k of demanded | joins (k≥2): d | loads base → cert |");
  console.log("| --- | ---: | ---: | ---: | --- | --- | --- | --- | ---: |");
  for (const [label, ws] of groups) {
    const n = ws.length;
    const cs = ws.flatMap((w) => w.computeds);
    const dem = cs.filter((c) => c.demanded && !c.dirty);
    const joins = dem.filter((c) => c.k >= 2);
    const watchers = ws.flatMap((w) => w.watchers);
    const per = (x) => (x / n).toFixed(1);
    console.log(
      `| ${label} | ${n} | ${per(sum(ws.map((w) => w.writes)))} | ${per(sum(ws.map((w) => w.marks)))} | ${per(watchers.length)} (${hist(watchers.map((w) => w.d))}) | ${per(cs.filter((c) => c.dirty).length)} / ${per(dem.length)} / ${per(cs.filter((c) => !c.demanded && !c.dirty).length)} | ${hist(dem.map((c) => c.k))} | ${hist(joins.map((c) => c.d))} | ${per(sum(dem.map((c) => c.base)))} → ${per(sum(dem.map((c) => c.cert)))} |`,
    );
  }
  const all = r.windows.flatMap((w) => w.computeds).filter((c) => c.demanded && !c.dirty);
  const single = all.filter((c) => c.k === 1);
  const cut = single.filter((c) => c.causesChanged === 0);
  const saves = all.filter((c) => c.base > c.cert);
  console.log(
    `\nDemanded STALE computeds: ${all.length}; k=1 ${pct(single.length, all.length)}; k=1 with the cause cut off ${pct(cut.length, all.length)}; certificate saves loads at ${pct(saves.length, all.length)} (${sum(saves.map((c) => c.base - c.cert))} loads of ${sum(all.map((c) => c.base))}).`,
  );
  console.log(`(d, k) of demanded: ${hist(all.map((c) => c.d * 1000 + c.k)).replace(/(\d+):/g, (_, x) => `(${Math.floor(x / 1000)},${x % 1000}):`)}\n`);
}
