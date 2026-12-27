// The verdict on a step of an A/B series: every timed row against the baseline,
// by the rule of protocol.mjs (`verdict`).
//
//   node bench/tools/verdict.mjs <timing.json> [more.json ...] [--out <file.md>]
//
// Input: results of run.mjs from bundles built with --main; other files are
// skipped. Every ratio comes from two processes that ran one after the other on
// the same runner. With --out, the ratios go to <file>.json as well, so a row
// that was measured again can be judged by the rounds of both runs.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DIAGNOSTIC, median, option, verdict } from "../protocol.mjs";

const args = process.argv.slice(2);
const out = option(args, "--out", undefined);
const at = args.indexOf("--out");
const files = args.filter((_, i) => at < 0 || (i !== at && i !== at + 1));

const ORDER = ["regression", "likely regression", "unclear", "slower", "parity", "faster", "likely gain", "gain"];
const groups = new Map();
let env;
for (const file of files) {
  const data = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(data?.rows) || !data.rows.some((row) => row.comparisons?.["quant-main"])) continue;
  env ??= data.env;
  // The A/A of a full run has this commit on both sides, whatever the baseline of the run is.
  const control = path.basename(file).includes("-aa");
  const flags = data.env.nodeFlags ?? [];
  const name = data.env.suite + (control ? " (A/A)" : "") + (flags.length !== 0 ? ` under ${flags.join(" ")}` : "");
  const rows = groups.get(name) ?? [];
  for (const row of data.rows) {
    const { rounds } = row.comparisons["quant-main"];
    rows.push({ id: row.id, ns: row["quant-main"].median, candidate: row.quant.median, ratios: rounds, median: median(rounds), verdict: verdict(rounds) });
  }
  groups.set(name, rows);
}
const diagnostic = [];
for (const [name, rows] of groups) {
  diagnostic.push(...rows.filter(({ id }) => DIAGNOSTIC.test(id)).map((row) => ({ suite: name, ...row, verdict: "diagnostic" })));
  const judged = rows.filter(({ id }) => !DIAGNOSTIC.test(id));
  if (judged.length !== 0) groups.set(name, judged);
  else groups.delete(name);
}
if (groups.size === 0 && diagnostic.length === 0) throw new Error("no timing against a baseline among the files");

const { quant, "quant-main": main } = env.manifest;
const count = (rows, name) => rows.filter((row) => row.verdict === name).length;
const geomean = (rows) => Math.exp(rows.reduce((sum, row) => sum + Math.log(row.median), 0) / rows.length);
const all = [...groups].flatMap(([suite, rows]) => rows.map((row) => ({ suite, ...row })));
const escaped = (id) => id.replaceAll(".", "\\.");
const lines = [
  quant.commit === main.commit
    ? `A/A: ${quant.commit} on both sides, so every verdict but parity is noise.`
    : `Candidate ${quant.commit}, baseline ${main.commit} (${main.version}).`,
  `${env.rounds} paired rounds; below 1 means less time than the baseline.`,
  "",
];
if (all.length === 0) lines.push("**No row to judge.**");
else judge();
if (diagnostic.length !== 0) {
  lines.push("", "**Diagnostic rows**, not judged: what counts is how their cost grows with N and what it is.", "", "| row | suite | ratio | range | baseline | candidate |", "| --- | --- | ---: | ---: | ---: | ---: |");
  for (const row of diagnostic) lines.push(`| ${row.id} | ${row.suite} | ${row.median.toFixed(3)} | ${Math.min(...row.ratios).toFixed(2)}..${Math.max(...row.ratios).toFixed(2)} | ${row.ns.toFixed(0)} ns | ${row.candidate.toFixed(0)} ns |`);
}
const text = lines.join("\n");
if (out !== undefined) {
  if (!out.endsWith(".md")) throw new Error("--out must end in .md (the ratios use the same stem)");
  writeFileSync(out, text + "\n");
  writeFileSync(out.replace(/\.md$/, ".json"), JSON.stringify({ candidate: quant.commit, baseline: main.commit, rounds: env.rounds, seed: env.seed, rows: [...all, ...diagnostic] }, null, 1) + "\n");
}
console.log(text);

/** The suites in one table, what follows from it, and every row. */
function judge() {
  lines.push(
    `| suite | rows | median | geometric mean | ${ORDER.join(" | ")} |`,
    `| --- | ---: | ---: | ---: | ${ORDER.map(() => "---:").join(" | ")} |`,
    ...[...groups].map(([suite, rows]) =>
      `| ${suite} | ${rows.length} | ${median(rows.map((row) => row.median)).toFixed(3)} | ${geomean(rows).toFixed(3)} | ${ORDER.map((name) => count(rows, name) || "").join(" | ")} |`),
    "",
  );
  const blocked = all.filter((row) => row.verdict === "regression");
  const again = all.filter((row) => row.verdict === "likely regression" || (row.verdict === "unclear" && row.median > 1));
  lines.push(blocked.length !== 0 ? `**Not accepted:** ${blocked.length} rows are more than 3 % slower in every round.` : "**No regression.**");
  if (again.length !== 0) lines.push("", `**Measure again** (input \`rows\`): \`^(${[...new Set(again.map((row) => escaped(row.id)))].join("|")})$\``);
  lines.push("", "| row | suite | ratio | range | rounds over 3 % slower / faster | baseline | verdict |", "| --- | --- | ---: | ---: | ---: | ---: | --- |");
  for (const row of all.sort((a, b) => ORDER.indexOf(a.verdict) - ORDER.indexOf(b.verdict) || b.median - a.median)) {
    const over = row.ratios.filter((r) => r > 1.03).length;
    const under = row.ratios.filter((r) => 1 / r > 1.03).length;
    lines.push(`| ${row.id} | ${row.suite} | ${row.median.toFixed(3)} | ${Math.min(...row.ratios).toFixed(2)}..${Math.max(...row.ratios).toFixed(2)} | ${over} / ${under} | ${row.ns.toFixed(0)} ns | ${row.verdict} |`);
  }
}
