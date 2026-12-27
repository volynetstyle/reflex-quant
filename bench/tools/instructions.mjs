// What one step costs without a clock: instructions, loads, stores and branches,
// counted by valgrind in optimized code. Two runs of one build agree to a
// fraction of a percent on any runner, so one more load in a hot path is
// visible here and lost in a timing.
//
//   node bench/tools/instructions.mjs --suite <name> --only <regexp> [--out <file.json>] <name>=<checkout> [...]
//
// The first checkout is the reference. Every one is built with the same adapter
// and takes the same number of steps. A process counts everything, so the cost
// of a step is the difference between two processes, one of which goes on for
// `steps` more. Where the instructions stand is the business of machine.mjs.
//
// It does not see waiting: dependent loads, store forwarding, a real cache. So
// it explains a timing and does not replace one.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { option } from "../protocol.mjs";
import { suiteOf } from "../suites.mjs";
import { ENGINE, bundle, checkouts, child, each, run, warmth } from "./counted.mjs";

const args = process.argv.slice(2);
const only = new RegExp(option(args, "--only", "."));
const out = option(args, "--out", null);
const refs = checkouts(args);

const VALGRIND = ["--tool=cachegrind", "--cache-sim=yes", "--branch-sim=yes", "--cachegrind-out-file=/dev/null"];
const MEASURES = ["instructions", "loads", "stores", "branches", "mispredicted", "L1 misses"];
const number = (text, pattern) => Number(pattern.exec(text)[1].replaceAll(",", ""));

async function count(file, suite, id, warm, steps) {
  const { stdout, stderr } = await run("valgrind", [...VALGRIND, process.execPath, ...child(file, suite, id, warm, steps)], { maxBuffer: 1 << 26 });
  const data = /D +refs: +[\d,]+ +\( *([\d,]+) rd +\+ +([\d,]+) wr\)/.exec(stderr);
  if (data === null) throw new Error(`${id}: no counts in what valgrind says:\n${stderr.slice(-2000)}`);
  return {
    sink: JSON.parse(stdout).sink,
    values: [
      number(stderr, /I +refs: +([\d,]+)/),
      ...data.slice(1).map((text) => Number(text.replaceAll(",", ""))),
      number(stderr, /Branches: +([\d,]+)/),
      number(stderr, /Mispredicts: +([\d,]+)/),
      number(stderr, /D1 +misses: +([\d,]+)/),
    ],
  };
}

const files = await Promise.all(refs.map(([name, checkout]) => bundle(name, checkout)));
const { name: suite, scenarios } = suiteOf(args);
const rows = scenarios.filter(({ id }) => only.test(id)).map(({ id }) => ({ id, of: refs.map(() => []) }));
if (rows.length === 0) {
  console.log(`No row of ${suite} matches ${only}.`);
  process.exit(0);
}

for (const row of rows) {
  row.warm = await warmth(files[0], suite, row.id);
  row.steps = row.warm / 4;
}
await each(rows.flatMap((row) => files.flatMap((file, k) => [0, row.steps].map((steps, half) => async () => {
  row.of[k][half] = await count(file, suite, row.id, row.warm, steps);
}))));

const report = rows.map(({ id, warm, steps, of }) => {
  const step = of.map(([before, after]) => after.values.map((value, m) => (value - before.values[m]) / steps));
  if (new Set(of.map(([, after]) => after.sink)).size !== 1) throw new Error(`${id}: the builds disagree about the result`);
  return { id, warm, steps, step: Object.fromEntries(refs.map(([name], k) => [name, step[k]])) };
});
const round = (x) => (x >= 100 ? x.toFixed(0) : x.toFixed(1));
const names = refs.map(([name]) => name);
for (const [m, measure] of MEASURES.entries()) {
  console.log(`\n### ${measure} per step\n\n| row | ${names.join(" | ")} |\n| --- | ${names.map(() => "---:").join(" | ")} |`);
  for (const { id, step } of report) {
    const base = step[names[0]][m];
    console.log(`| ${id} | ${names.map((name, k) => (k === 0 ? round(base) : `${round(step[name][m])} (${(step[name][m] / base).toFixed(3)})`)).join(" | ")} |`);
  }
}
if (out !== null) {
  mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  writeFileSync(out, JSON.stringify({ suite, engine: process.version, flags: ENGINE, measures: MEASURES, rows: report }, null, 2) + "\n");
}
