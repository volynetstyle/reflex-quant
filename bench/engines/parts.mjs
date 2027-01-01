// What each part of a change does, alone and beside the others.
//
//   node bench/engines/parts.mjs <results.json of run.mjs> [...] [--out <file.md>]
//
// The builds are, in this order: the base, one with each part alone (`X`), one with
// everything but that part (`noX`), and `all`. From the times of one round:
//
//   X alone       X / base
//   X beside      all / noX, what it does when the others are there
//   all           all / base
//   X, others     (all * base) / (noX * X): not 1 if X costs or saves something
//                 else beside the others than alone
//   together      all / base over the product of the parts alone: not 1 if the
//                 parts do not add up
//   A/A           the same build twice
//
// A build `X` without a `noX` is only compared with the base.
//
// Each is judged by the rule of protocol.mjs, 3 % in 7 rounds of 9. The last two
// kinds divide more times by each other and are the noisier for it.
import { readFileSync, writeFileSync } from "node:fs";
import { LIMIT, median, option, verdict } from "../protocol.mjs";

const args = process.argv.slice(2);
const out = option(args, "--out", null);
const runs = args.filter((arg, i) => arg.endsWith(".json") && args[i - 1] !== "--out").map((file) => JSON.parse(readFileSync(file, "utf8")));

const TIMES = {
  cold: ({ setup, groups }) => setup + groups.slice(0, 6).reduce((a, b) => a + b, 0),
  early: ({ setup, groups }) => setup + groups.slice(0, 10).reduce((a, b) => a + b, 0),
  steady: ({ ns }) => ns,
};
const geomean = (values) => Math.exp(values.reduce((sum, x) => sum + Math.log(x), 0) / values.length);
const row = (cells) => `| ${cells.join(" | ")} |`;
const table = (head, body) => [row(head), row(head.map((_, i) => (i === 0 ? "---" : "---:"))), ...body.map(row)].join("\n");
const moved = (word) => /regression|gain/.test(word);
const lines = [];

for (const platform of [...new Set(runs.map((run) => run.platform))]) {
  const of = runs.filter((run) => run.platform === platform);
  const { builds, rounds, engines } = of[0];
  const [base] = builds;
  const all = builds.at(-2);
  const parts = builds.filter((name) => builds.includes(`no${name}`));
  const rest = builds.slice(1, -2).filter((name) => !parts.includes(name) && !parts.includes(name.replace(/^no/, "")));
  const samples = new Map(of.flatMap((run) => run.samples.map((s) => [[s.engine, s.build, s.suite, s.id, s.round].join("|"), s])));
  const rows = [...new Set(of.flatMap((run) => run.samples.map((s) => `${s.suite}|${s.id}`)))];
  const EFFECTS = [
    ...parts.map((x) => [`${x} alone`, (t) => t(x) / t(base)]),
    ...parts.map((x) => [`${x} beside`, (t) => t(all) / t(`no${x}`)]),
    ...rest.map((x) => [x, (t) => t(x) / t(base)]),
    [all, (t) => t(all) / t(base)],
    ...parts.map((x) => [`${x}, others`, (t) => (t(all) * t(base)) / (t(`no${x}`) * t(x))]),
    ...(parts.length === 0 ? [] : [["together", (t) => t(all) / t(base) / parts.reduce((product, x) => (product * t(x)) / t(base), 1)]]),
    ["A/A", (t) => t(`${all}-again`) / t(all)],
  ];
  lines.push(`## ${platform}`, "", `${engines.node} and ${engines.other}; ${[...new Set(of.map((run) => run.cpu))].join(", ")}; ${rows.length} rows, ${rounds} rounds. Below 1 is faster.`, "");
  for (const engine of [...new Set(of.flatMap((run) => run.samples.map((s) => s.engine)))]) {
    for (const [time, value] of Object.entries(TIMES)) {
      const found = rows.map((key) => ({
        key,
        effects: EFFECTS.map(([, ratio]) => {
          const list = Array.from({ length: rounds }, (_, round) => ratio((build) => value(samples.get([engine, build, key, round].join("|")))));
          return { middle: median(list), word: verdict(list), over: list.filter((r) => r > LIMIT).length, under: list.filter((r) => 1 / r > LIMIT).length };
        }),
      }));
      lines.push(`### ${engine}, ${time}`, "", table(["effect", "geomean", "gain", "loss", "unclear"], EFFECTS.map(([name], e) => {
        const words = found.map(({ effects }) => effects[e].word);
        return [name, geomean(found.map(({ effects }) => effects[e].middle)).toFixed(3), words.filter((w) => w.endsWith("gain")).length, words.filter((w) => w.endsWith("regression")).length, words.filter((w) => w === "unclear").length];
      })), "");
      // A cell in bold has a verdict: 3 % in at least 7 of 9 rounds.
      const told = found.filter(({ effects }) => effects.slice(0, 2 * parts.length + rest.length + 1).some(({ word }) => moved(word)));
      if (told.length !== 0) {
        lines.push(`<details><summary>${engine}, ${time}: ${told.length} rows that moved</summary>`, "", table(["row", ...EFFECTS.map(([name]) => name)], told.map(({ key, effects }) => [key.replace("|", " "), ...effects.map(({ middle, word }) => (moved(word) ? `**${middle.toFixed(3)}**` : middle.toFixed(3)))])), "", "</details>", "");
      }
    }
  }
}
const text = lines.join("\n");
if (out !== null) writeFileSync(out, text + "\n");
console.log(text);
