// A few rows again, on many machines: is a difference that of the builds?
//
//   node bench/engines/again.mjs <results.json of run.mjs> [...] [--out <file.md>]
//
// Every machine has timed every build, and every version is there as more than one
// build of its own checkout: `near`, `near.2`, `near.3`. The rounds of one machine
// share what that machine is like, so the unit is the machine: one number for each,
// the median over its rounds, and the interval is a bootstrap over machines.
//
//   version / first      the median over its builds and the same of the first version
//   within               the largest ratio of two builds of one version: what the
//                        same code differs by
import { readFileSync, writeFileSync } from "node:fs";
import { median, option, randomOf } from "../protocol.mjs";

const args = process.argv.slice(2);
const out = option(args, "--out", null);
const runs = args.filter((arg, i) => arg.endsWith(".json") && args[i - 1] !== "--out").map((file) => JSON.parse(readFileSync(file, "utf8")));
const versionOf = (build) => build.replace(/-again$/, "").replace(/\.\d+$/, "");
const row = (cells) => `| ${cells.join(" | ")} |`;
const random = randomOf(1);

/** 95 % of the medians of samples drawn from `list` with replacement. */
function interval(list) {
  const found = Array.from({ length: 4000 }, () => median(list.map(() => list[Math.floor(random() * list.length)]))).sort((a, b) => a - b);
  return [found[100], found[3899]];
}

const { builds } = runs[0];
const versions = [...new Set(builds.map(versionOf))];
const lines = [];
for (const platform of [...new Set(runs.map((run) => run.platform))]) {
  const of = runs.filter((run) => run.platform === platform);
  lines.push(`## ${platform}, ${of.length} machines`, "", [...new Set(of.map((run) => run.cpu))].map((cpu) => `${of.filter((run) => run.cpu === cpu).length} x ${cpu}`).join("; "), "");
  for (const engine of [...new Set(of[0].samples.map((s) => s.engine))]) {
    const keys = [...new Set(of.flatMap((run) => run.samples.map((s) => `${s.suite} ${s.id}`)))];
    lines.push(`### ${engine}`, "", row(["row", "version", "median ns", "ratio", "95 %", "machines above 1.03", "below 1/1.03", "within one version"]), row(["---", "---", "---:", "---:", "---:", "---:", "---:", "---:"]));
    for (const key of keys) {
      const machines = of.map((run) => {
        const samples = run.samples.filter((s) => s.engine === engine && `${s.suite} ${s.id}` === key);
        return new Map(builds.map((build) => [build, median(samples.filter((s) => s.build === build).map((s) => s.ns))]));
      });
      const middle = (machine, version) => median(builds.filter((build) => versionOf(build) === version).map((build) => machine.get(build)));
      for (const version of versions) {
        const ratios = machines.map((machine) => middle(machine, version) / middle(machine, versions[0]));
        const own = machines.map((machine) => {
          const times = builds.filter((build) => versionOf(build) === version).map((build) => machine.get(build));
          return Math.max(...times) / Math.min(...times);
        });
        const first = version === versions[0];
        const [low, high] = interval(ratios);
        lines.push(row([key, version, median(machines.map((machine) => middle(machine, version))).toPrecision(4), ...(first ? ["", "", "", ""] : [median(ratios).toFixed(3), `${low.toFixed(3)}-${high.toFixed(3)}`, ratios.filter((r) => r > 1.03).length, ratios.filter((r) => r < 1 / 1.03).length]), median(own).toFixed(3)]));
      }
    }
    // Every machine of every row, by build: two modes hide behind a median.
    lines.push("", `<details><summary>${engine}: the median of every build on every machine, ns</summary>`, "", row(["row", "cpu", ...builds]), row(["---", "---", ...builds.map(() => "---:")]));
    for (const key of keys) {
      for (const run of of) {
        const samples = run.samples.filter((s) => s.engine === engine && `${s.suite} ${s.id}` === key);
        lines.push(row([key, run.cpu, ...builds.map((build) => median(samples.filter((s) => s.build === build).map((s) => s.ns)).toPrecision(4))]));
      }
    }
    lines.push("", "</details>", "");
  }
}
const text = lines.join("\n");
if (out !== null) writeFileSync(out, text + "\n");
console.log(text);
