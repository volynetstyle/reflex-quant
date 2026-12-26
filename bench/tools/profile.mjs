// Where the time of a workload goes: self time by function and by line, for
// `src/` and for the baseline next to it. Readable bundles, so the names are
// those of the sources; V8 reports inlined functions under their own names.
//
//   node bench/build.mjs --main <checkout>
//   node bench/tools/profile.mjs --suite <name> --only <regexp> [--lines 14]
//
// A profile shows where to look. What a change gains is timed by bench/run.mjs.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { suiteOf } from "../suites.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const option = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? fallback : process.argv[at + 1];
};
const suite = option("suite", "scenarios");
const only = new RegExp(option("only", "."));
const lines = Number(option("lines", "14"));
const bundles = ["quant-readable", "quant-main-readable"].filter((name) =>
  existsSync(path.join(root, ".cache/bench", name)),
);

function profile(bundle, id) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "quant-profile-"));
  const file = path.join(root, ".cache/bench", bundle);
  try {
    const out = execFileSync(
      process.execPath,
      ["--expose-gc", "--cpu-prof", "--cpu-prof-interval", "100", "--cpu-prof-dir", dir,
        path.join(root, "bench/worker.mjs"), file, id, "--suite", suite],
      { cwd: root, encoding: "utf8", maxBuffer: 1 << 26 },
    );
    const { nsPerStep } = JSON.parse(out.trim().split("\n").pop());
    const { nodes, samples, timeDeltas } = JSON.parse(readFileSync(path.join(dir, readdirSync(dir)[0]), "utf8"));
    const names = new Map();
    const ticks = new Map();
    let all = 0;
    const byId = new Map(nodes.map((n) => [n.id, n.callFrame]));
    samples.forEach((sample, i) => {
      const frame = byId.get(sample);
      const kernel = frame.url.endsWith(`${bundle}/index.mjs`);
      const name = kernel ? frame.functionName || "(callback)" : frame.functionName.startsWith("(") ? frame.functionName : "workload";
      if (name === "(idle)" || name === "(program)") return;
      names.set(name, (names.get(name) ?? 0) + timeDeltas[i]);
      all += timeDeltas[i];
    });
    let sum = 0;
    for (const n of nodes) {
      if (!n.callFrame.url.endsWith(`${bundle}/index.mjs`)) continue;
      for (const { line, ticks: k } of n.positionTicks ?? []) {
        ticks.set(line, (ticks.get(line) ?? 0) + k);
        sum += k;
      }
    }
    const text = readFileSync(path.join(file, "index.mjs"), "utf8").split("\n");
    return {
      nsPerStep,
      names: [...names].map(([name, time]) => [name, time / all]).sort((a, b) => b[1] - a[1]),
      lines: [...ticks].sort((a, b) => b[1] - a[1]).slice(0, lines).map(([line, k]) => [k / sum, line, text[line - 1].trim()]),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

for (const { id } of suiteOf(["--suite", suite]).scenarios.filter((s) => only.test(s.id))) {
  console.log(`\n### ${id}\n`);
  const of = bundles.map((bundle) => [bundle.replace("-readable", ""), profile(bundle, id)]);
  const functions = new Set(of.flatMap(([, p]) => p.names.filter(([, share]) => share >= 0.01).map(([name]) => name)));
  const cost = (p, name) => (p.names.find(([n]) => n === name)?.[1] ?? 0) * p.nsPerStep;
  console.log(`| self time, ns a step | ${of.map(([name]) => name).join(" | ")} |\n| --- | ${of.map(() => "---:").join(" | ")} |`);
  console.log(`| all | ${of.map(([, p]) => p.nsPerStep.toFixed(0)).join(" | ")} |`);
  for (const name of [...functions].sort((a, b) => cost(of[0][1], b) - cost(of[0][1], a)))
    console.log(`| ${name} | ${of.map(([, p]) => cost(p, name).toFixed(1)).join(" | ")} |`);
  for (const [name, p] of of) {
    console.log(`\n${name}, by line:\n\n\`\`\`text`);
    for (const [share, line, text] of p.lines) console.log(`${(100 * share).toFixed(1).padStart(5)}%  ${line}: ${text.slice(0, 120)}`);
    console.log("```");
  }
}
