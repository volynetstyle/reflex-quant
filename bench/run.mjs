// Fresh process per runtime/scenario/round. Scenario blocks keep comparisons
// close in time; balanced runtime positions limit order and drift bias.
//   node bench/build.mjs && node bench/run.mjs [--suite scenarios|mechanisms|scaling]
//     [--rounds 9] [--seed 625341585] [--only regex] [--out file.json] [--verify-only] [--jobs n]
//     [--pair] [--allow-empty]
//
// --pair times the two Quant builds only, for a step of an A/B series; the
// others are still verified. --allow-empty: a suite without a selected row is
// no error. BENCH_NODE_FLAGS adds engine flags to the timed processes.
//
// --jobs bounds the concurrent verification processes (default: available
// parallelism). Verification ends before the first timed process starts, and
// timed processes always run one at a time.
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { arch, availableParallelism, cpus, platform, release } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { suiteOf } from "./suites.mjs";
import { assertEquivalent, integer, option, pairedRatio, pool, PROTOCOL, randomOf, roundOrder, sha256, shuffle, summarize, TIMING, verifyBundles } from "./protocol.mjs";

const root = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const { name: suite, scenarios } = suiteOf(args);
const rounds = integer(option(args, "--rounds", 9), "--rounds");
const seed = integer(option(args, "--seed", 0x2545f491), "--seed", 0, 0xffffffff);
const only = new RegExp(option(args, "--only", "."));
const jobs = integer(option(args, "--jobs", availableParallelism()), "--jobs");
const outFile = path.resolve(option(args, "--out", path.join(root, ".cache/bench/results.json")));
if (!outFile.endsWith(".json")) throw new Error("--out must end in .json (the Markdown report uses the same stem)");
const directory = path.join(root, ".cache/bench");
const manifest = JSON.parse(readFileSync(path.join(directory, "manifest.json"), "utf8"));
const compareMain = manifest["quant-main"] !== undefined;
const pair = args.includes("--pair");
if (pair && !compareMain) throw new Error("--pair needs bundles built with --main");
const nodeFlags = (process.env.BENCH_NODE_FLAGS ?? "").split(/\s+/).filter(Boolean);
const verified = compareMain ? ["quant", "quant-main", "reflex", "alien"] : ["quant", "reflex", "alien"];
const references = pair ? ["quant"] : ["quant", "reflex", "alien"];
const runtimes = pair ? ["quant", "quant-main"] : verified;
const worker = path.join(root, "bench/worker.mjs");
const selected = scenarios.filter((s) => only.test(s.id));
if (selected.length === 0) {
  if (!args.includes("--allow-empty")) throw new Error(`no workloads selected in ${suite}`);
  console.log(`no workloads selected in ${suite}`);
  process.exit(0);
}
verifyBundles(directory, manifest, verified);
for (const [file, expected] of Object.entries(manifest.harness?.files ?? {})) {
  if (sha256(readFileSync(path.join(root, "bench", file))) !== expected) throw new Error(`${file}: harness changed since bundle build; run node bench/build.mjs`);
}

const workerArgs = (runtime, id, extra) => ["--expose-gc", worker, path.join(directory, runtime), id, "--suite", suite, ...extra];
const options = { cwd: root, encoding: "utf8", timeout: 180_000, maxBuffer: 1 << 26 };
const lastLine = (stdout) => JSON.parse(stdout.trim().split("\n").pop());
const runWorker = (runtime, id, extra = []) => lastLine(execFileSync(process.execPath, [...nodeFlags, ...workerArgs(runtime, id, extra)], options));
const execFileAsync = promisify(execFile);

// A disagreement is fatal before any timing, even without --verify-only.
// Each runtime/scenario pair still verifies in its own fresh process.
const pairs = selected.flatMap((s) => verified.map((name) => [s.id, name]));
const checks = await pool(pairs, jobs, async ([id, name]) => lastLine((await execFileAsync(process.execPath, workerArgs(name, id, ["--verify"]), options)).stdout));
const verification = {};
pairs.forEach(([id, name], at) => ((verification[id] ??= {})[name] = checks[at]));
for (const s of selected) assertEquivalent(s.id, verification[s.id]);
if (args.includes("--verify-only")) {
  console.log(`${selected.length} scenarios verified on ${verified.join(", ")}: full numeric traces and callback work agree`);
  process.exit(0);
}

const random = randomOf(seed);
const bases = Object.fromEntries(selected.map((s) => [s.id, shuffle(references, random)]));
const results = {};
const schedule = [];
for (let round = 0; round < rounds; round++) {
  const blocks = [];
  for (const s of shuffle(selected, random)) {
    const order = roundOrder(bases[s.id], round).flatMap((name) => {
      if (!compareMain || name !== "quant") return [name];
      return round % 2 ? ["quant-main", "quant"] : ["quant", "quant-main"];
    });
    blocks.push({ id: s.id, order });
    for (const name of order) {
      const m = runWorker(name, s.id);
      if (!Number.isFinite(m.nsPerStep) || m.nsPerStep <= 0) throw new Error(`${name}/${s.id}: invalid timing`);
      if (m.checksum !== verification[s.id][name].checksum) throw new Error(`${name}/${s.id}: timed process disagrees with preflight`);
      ((results[s.id] ??= {})[name] ??= []).push(m);
    }
  }
  schedule.push(blocks);
  process.stderr.write(`round ${round + 1}/${rounds}\n`);
}

const rows = selected.map((s) => {
  const row = { id: s.id, group: s.group, note: s.note };
  for (const name of runtimes) {
    const samples = results[s.id][name];
    row[name] = { ...summarize(samples.map((m) => m.nsPerStep)), samples };
  }
  row.comparisons = Object.fromEntries(runtimes.filter((name) => name !== "quant")
    .map((name) => [name, pairedRatio(row.quant.rounds, row[name].rounds)]));
  // Historical consumers use ratios of medians. Keep them explicitly separate
  // from the median of within-round ratios used by the new report.
  if (!pair) {
    row.quantVsBest = row.quant.median / Math.min(row.reflex.median, row.alien.median);
    row.quantVsReflex = row.quant.median / row.reflex.median;
    row.quantVsAlien = row.quant.median / row.alien.median;
  }
  if (compareMain) row.mainComparison = { ...row.comparisons["quant-main"], quant: row.quant.rounds, main: row["quant-main"].rounds };
  return row;
});

const env = {
  node: process.version, v8: process.versions.v8, cpu: cpus()[0]?.model, cores: cpus().length,
  os: `${platform()} ${release()} ${arch()}`, api: "native-operations-v1", protocol: PROTOCOL,
  suite, rounds, seed, timing: TIMING, timed: runtimes, nodeFlags, manifest, invalid: [],
  ci: process.env.GITHUB_ACTIONS === "true", run: process.env.GITHUB_RUN_ID ?? null,
  comparison: "median of within-round time ratios; percentile bootstrap 95% interval over 4000 whole-round resamples (at least 5 rounds)",
  legacyRatios: "quantVsBest/quantVsReflex/quantVsAlien are ratios of runtime medians, for historical readers only",
};
mkdirSync(path.dirname(outFile), { recursive: true });
writeFileSync(outFile, JSON.stringify({ env, verification, schedule, rows }, null, 2) + "\n");

const fmt = (ns) => ns >= 1e6 ? `${(ns / 1e6).toFixed(2)} ms` : ns >= 1e3 ? `${(ns / 1e3).toFixed(2)} µs` : `${ns.toFixed(1)} ns`;
const rivals = runtimes.filter((name) => name !== "quant");
const ratio = (r) => `${r.median.toFixed(3)} ${r.ci95 ? `[${r.ci95.map((x) => x.toFixed(3)).join(", ")}]` : "[interval unavailable: <5 rounds]"}`;
const columns = ["scenario", ...runtimes, ...rivals.map((name) => `quant / ${name} (paired, 95% interval)`)];
const lines = [
  `Node ${env.node} (V8 ${env.v8}), ${env.cpu} x${env.cores}, ${env.os}; ${rounds} rounds; ${env.api}; ${PROTOCOL}; seed ${seed}`,
  `Quant ${manifest.quant.version ?? ""} ${manifest.quant.commit ?? "unknown revision"}${manifest.quant.dirty ? " (modified source)" : ""}; Reflex ${manifest.reflex.commit.slice(0, 7)}; alien-signals ${manifest.alien.version}.`,
  ...(compareMain ? [`Main baseline ${manifest["quant-main"].commit}.`] : []),
  ...(nodeFlags.length !== 0 ? [`Timed with ${nodeFlags.join(" ")}.`] : []),
  env.ci ? `CI run ${env.run}.` : "Local diagnostic run; not a published CI benchmark result.",
  "",
  "Times are medians of process-round medians. Ratios pair the same round on this runner; below 1 means less time.",
  "Intervals resample whole rounds, not batches. They describe this run's noise; they do not establish a ranking across CPUs or workloads.",
  "No aggregate winner is selected. Verification checks observable results and callback counts for these workloads, not full semantic equivalence between libraries.",
  "",
  `| ${columns.join(" | ")} |`,
  `| --- | ${columns.slice(1).map(() => "---:").join(" | ")} |`,
  ...rows.map((r) => `| ${[r.id, ...runtimes.map((name) => fmt(r[name].median)), ...rivals.map((name) => ratio(r.comparisons[name]))].join(" | ")} |`),
  "", "Round ranges (min..max of process-round medians):", "",
  ...rows.map((r) => `- ${r.id}: ${runtimes.map((name) => `${name} ${fmt(r[name].min)}..${fmt(r[name].max)}`).join(", ")}`),
];
const table = lines.join("\n");
writeFileSync(outFile.replace(/\.json$/, ".md"), table + "\n");
console.log(table);
