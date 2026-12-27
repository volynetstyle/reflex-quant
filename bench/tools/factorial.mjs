// Two changes, alone and together: four builds of the kernel, timed next to
// each other in one job. Two pairwise runs cannot tell what each change costs
// next to the other one: their runners differ, and so do their baselines.
//
//   node bench/tools/factorial.mjs [--only <regexp>] [--rounds 16] [--seed <n>] [--out <file.json>]
//     <control>=<checkout> <a>=<checkout> <b>=<checkout> <both>=<checkout>
//
// Every row of the suites below is verified on all four builds, and then timed
// in fresh processes, one at a time. The order of the four turns from round to
// round, and every eight rounds each build has stood twice in every place.
//
// The report has the three builds against the control, what each change does
// when the other is there already, and the interaction:
//
//   (both * control) / (a * b)
//
// Above 1 the two cost more together than their costs alone say, below 1 less.
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { availableParallelism, cpus } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { assertEquivalent, integer, LIMIT, median, option, pairedRatio, pool, randomOf, roundOrder, shuffle, verdict } from "../protocol.mjs";
import { suites } from "../suites.mjs";
import { bundle, checkouts } from "./counted.mjs";

const args = process.argv.slice(2);
const only = new RegExp(option(args, "--only", "."));
const rounds = integer(option(args, "--rounds", 16), "--rounds");
const seed = integer(option(args, "--seed", 0x2545f491), "--seed", 0, 0xffffffff);
const out = option(args, "--out", null);
const refs = checkouts(args);
if (refs.length !== 4) throw new Error("name four builds: the control, one change, the other, both");

const SUITES = ["mechanisms", "scenarios", "topologies", "scaling", "tradeoffs"];
const rows = SUITES.flatMap((suite) => suites[suite].filter(({ id }) => only.test(id)).map(({ id }) => ({ suite, id, times: [[], [], [], []] })));
if (rows.length === 0) throw new Error(`no row matches ${only}`);

const worker = path.resolve(import.meta.dirname, "../worker.mjs");
const directories = (await Promise.all(refs.map(([name, checkout]) => bundle(name, checkout)))).map((file) => path.dirname(file));
const command = (k, { suite, id }, extra = []) => ["--expose-gc", worker, directories[k], id, "--suite", suite, ...extra];
const options = { encoding: "utf8", timeout: 180_000, maxBuffer: 1 << 26 };
const lastLine = (stdout) => JSON.parse(stdout.trim().split("\n").pop());

const checks = await pool(rows.flatMap((row) => refs.map((_, k) => [row, k])), availableParallelism(), async ([row, k]) =>
  lastLine((await promisify(execFile)(process.execPath, command(k, row, ["--verify"]), options)).stdout));
rows.forEach((row, at) => assertEquivalent(row.id, Object.fromEntries(refs.map(([name], k) => [name, checks[at * refs.length + k]]))));
process.stderr.write(`${rows.length} rows verified on ${refs.map(([name]) => name).join(", ")}\n`);

const random = randomOf(seed);
const bases = new Map(rows.map((row) => [row, shuffle([0, 1, 2, 3], random)]));
for (let round = 0; round < rounds; round++) {
  for (const row of shuffle(rows, random)) {
    for (const k of roundOrder(bases.get(row), round)) {
      const { nsPerStep } = lastLine(execFileSync(process.execPath, command(k, row), options));
      if (!Number.isFinite(nsPerStep) || nsPerStep <= 0) throw new Error(`${refs[k][0]}/${row.id}: invalid timing`);
      row.times[k].push(nsPerStep);
    }
  }
  process.stderr.write(`round ${round + 1}/${rounds}\n`);
}

const product = (x, y) => x.map((ns, i) => ns * y[i]);
const [control, a, b, both] = refs.map(([name]) => name);
/** What is compared: the name, and from the times of a row the two sides. */
const EFFECTS = [
  [`${a} / ${control}`, ([o, x]) => [x, o]],
  [`${b} / ${control}`, ([o, , y]) => [y, o]],
  [`${both} / ${control}`, ([o, , , z]) => [z, o]],
  [`${a}, with ${b}`, ([, , y, z]) => [z, y]],
  [`${b}, with ${a}`, ([, x, , z]) => [z, x]],
  ["interaction", ([o, x, y, z]) => [product(z, o), product(x, y)]],
];
const report = rows.map(({ suite, id, times }) => ({
  suite,
  id,
  times: Object.fromEntries(refs.map(([name], k) => [name, times[k]])),
  effects: Object.fromEntries(EFFECTS.map(([name, sides]) => {
    const { median: ratio, ci95, rounds: ratios = null } = pairedRatio(...sides(times));
    const each = ratios ?? sides(times)[0].map((ns, i) => ns / sides(times)[1][i]);
    return [name, { ratio, ci95, over: each.filter((r) => r > LIMIT).length, under: each.filter((r) => 1 / r > LIMIT).length, verdict: verdict(each) }];
  })),
}));

const cpu = cpus()[0]?.model.trim();
const cell = ({ ratio, over, under }) => `${ratio.toFixed(3)} (${over}/${under})`;
const names = EFFECTS.map(([name]) => name);
const lines = [
  `${cpu}, Node ${process.version}; ${rounds} rounds, seed ${seed}. Medians of the ratios within a round, and in how many rounds the first is over 3 % slower / faster.`,
  "",
  `| row | ${control} | ${names.join(" | ")} |`,
  `| --- | ---: | ${names.map(() => "---:").join(" | ")} |`,
  ...report.map(({ id, times, effects }) => `| ${id} | ${median(times[control]).toFixed(0)} ns | ${names.map((name) => cell(effects[name])).join(" | ")} |`),
];
console.log(lines.join("\n"));
if (out !== null) {
  mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  writeFileSync(out, JSON.stringify({ cpu, node: process.version, rounds, seed, builds: refs.map(([name]) => name), rows: report }, null, 2) + "\n");
}
