// What each step from version to version did in each engine.
//
//   node bench/engines/report.mjs <results.json> [...] [--out <file.md>]
//
// Three times of a process: `cold`, the setup and the first 63 steps; `early`, the
// setup and the first 1,023; `steady`, a step after the warm-up. A row is judged in
// each engine by the rule of protocol.mjs (`verdict`), and the pair of verdicts
// gives its class:
//
//   universal       both engines gain
//   V8 only         V8 gains, JavaScriptCore stays within 3 %
//   JSC only        the other way round
//   antagonistic    one gains, the other loses
//   loss            at least one loses and none gains
//   even            neither moves
//   open            too few rounds agree in one of them
import { readFileSync, writeFileSync } from "node:fs";
import { median, option, verdict } from "../protocol.mjs";

const args = process.argv.slice(2);
const out = option(args, "--out", null);
const files = args.filter((arg, i) => arg.endsWith(".json") && args[i - 1] !== "--out");
const runs = files.map((file) => JSON.parse(readFileSync(file, "utf8")));

const TIMES = {
  cold: ({ setup, groups }) => setup + groups.slice(0, 6).reduce((a, b) => a + b, 0),
  early: ({ setup, groups }) => setup + groups.slice(0, 10).reduce((a, b) => a + b, 0),
  steady: ({ ns }) => ns,
};
const SIDE = { regression: "loss", "likely regression": "loss", gain: "gain", "likely gain": "gain", unclear: "open", slower: "even", parity: "even", faster: "even" };
const CLASSES = ["universal", "V8 only", "JSC only", "antagonistic", "loss", "even", "open"];
function classOf(v8, jsc) {
  if (v8 === "open" || jsc === "open") return "open";
  if (v8 === jsc) return v8 === "gain" ? "universal" : v8;
  if (v8 === "even" || jsc === "even") return v8 === "gain" ? "V8 only" : jsc === "gain" ? "JSC only" : "loss";
  return "antagonistic";
}
const geomean = (values) => Math.exp(values.reduce((sum, x) => sum + Math.log(x), 0) / values.length);
const row = (cells) => `| ${cells.join(" | ")} |`;
const table = (head, body) => [row(head), row(head.map((_, i) => (i === 0 ? "---" : "---:"))), ...body.map(row)].join("\n");
const lines = [];

for (const platform of [...new Set(runs.map((run) => run.platform))]) {
  const of = runs.filter((run) => run.platform === platform);
  const { builds, rounds, engines } = of[0];
  const samples = new Map(of.flatMap((run) => run.samples.map((s) => [[s.engine, s.build, s.suite, s.id, s.round].join("|"), s])));
  const rows = [...new Set(of.flatMap((run) => run.samples.map((s) => `${s.suite}|${s.id}`)))];
  const names = [...new Set(of.flatMap((run) => run.samples.map((s) => s.engine)))];
  const again = builds.at(-1);
  const real = builds.slice(0, -1);
  const steps = [...real.slice(1).map((build, i) => [build, real[i]]), [real.at(-1), real[0]], [again, real.at(-1)]];
  const label = ([now, before]) => (now === again ? "A/A" : `${now} / ${before}`);
  const ratios = (engine, [now, before], key, time) =>
    Array.from({ length: rounds }, (_, round) => TIMES[time](samples.get([engine, now, key, round].join("|"))) / TIMES[time](samples.get([engine, before, key, round].join("|"))));

  lines.push(`## ${platform}`, "", `${names.map((name) => (name === "node" ? engines.node : engines.other)).join(" and ")}; ${[...new Set(of.map((run) => run.cpu))].join(", ")}; ${rows.length} rows, ${rounds} rounds. Below 1 the newer build is faster.`, "");
  for (const time of Object.keys(TIMES)) {
    const judged = new Map();
    for (const step of steps) {
      judged.set(step, rows.map((key) => {
        const per = Object.fromEntries(names.map((engine) => {
          const list = ratios(engine, step, key, time);
          return [engine, { middle: median(list), side: SIDE[verdict(list)], list }];
        }));
        return { key, per, kind: names.length === 2 ? classOf(per.node.side, per[names.find((name) => name !== "node")].side) : per[names[0]].side };
      }));
    }
    lines.push(`### ${time}`, "", table(
      ["step", ...names.flatMap((name) => [`${name}: geomean`, "gain / loss / open"]), ...CLASSES],
      steps.map((step) => {
        const list = judged.get(step);
        return [label(step), ...names.flatMap((name) => [geomean(list.map(({ per }) => per[name].middle)).toFixed(3), ["gain", "loss", "open"].map((side) => list.filter(({ per }) => per[name].side === side).length).join(" / ")]), ...CLASSES.map((kind) => list.filter((it) => it.kind === kind).length || "")];
      }),
    ), "");
    for (const step of steps) {
      const told = judged.get(step).filter(({ kind }) => ["antagonistic", "loss", "V8 only", "JSC only", "universal"].includes(kind));
      if (told.length === 0) continue;
      const most = ({ per }) => Math.max(...names.map((name) => Math.abs(Math.log(per[name].middle))));
      told.sort((a, b) => CLASSES.indexOf(a.kind) - CLASSES.indexOf(b.kind) || most(b) - most(a));
      lines.push(`<details><summary>${time}, ${label(step)}: ${told.length} rows that moved</summary>`, "", table(["row", "class", ...names.map((name) => `${name} (range)`)], told.map(({ key, kind, per }) => [key.replace("|", " "), kind, ...names.map((name) => `${per[name].middle.toFixed(3)} (${Math.min(...per[name].list).toFixed(2)}-${Math.max(...per[name].list).toFixed(2)})`)])), "", "</details>", "");
    }
  }
  // Which engine runs the last version how fast, to know what the ratios are ratios of.
  if (names.length === 2) {
    const other = names.find((name) => name !== "node");
    const over = (time) => geomean(rows.map((key) => median(Array.from({ length: rounds }, (_, round) => TIMES[time](samples.get([other, real.at(-1), key, round].join("|"))) / TIMES[time](samples.get(["node", real.at(-1), key, round].join("|")))))));
    lines.push(`${real.at(-1)} in ${other} over node, geometric mean: ${Object.keys(TIMES).map((time) => `${time} ${over(time).toFixed(2)}`).join(", ")}.`, "");
  }
}
const text = lines.join("\n");
if (out !== null) writeFileSync(out, text + "\n");
console.log(text);
