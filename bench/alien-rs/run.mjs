// Quant (JS on Node) vs alien-signals-rs (native Rust) on the alien-rs suite:
// the main graph scenarios plus the alien-signals-rs propagate grid.
//
//   node bench/build.mjs
//   node bench/alien-rs/run.mjs --rust <worker binary> [--rounds 16]
//        [--seed 625341585] [--only regex] [--out file.json] [--verify-only]
//   node bench/alien-rs/run.mjs --report <dir of result JSON files>
//
// Quant runs in the main harness unchanged (bench/worker.mjs on the verified
// quant bundle); the Rust worker implements the same protocol. Before any
// timing, both sides must produce the same SHA-256 trace of results and
// callback work for every scenario; a mismatch is fatal.
//
// Four timed runtimes per scenario: quant, rust and an A/A copy of each
// (identical program, separate process) that measures this runner's noise.
// Positions rotate by roundOrder; scenario blocks are reshuffled per round.
// Every process is fresh. Ratios are medians of within-round ratios with a
// bootstrap 95% interval over whole rounds (bench/protocol.mjs).

import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { arch, cpus, platform, release } from "node:os";
import path from "node:path";
import { suites } from "../suites.mjs";
import {
  assertEquivalent,
  integer,
  option,
  pairedRatio,
  PROTOCOL,
  randomOf,
  roundOrder,
  sha256,
  shuffle,
  summarize,
  TIMING,
  verifyBundles,
} from "../protocol.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const args = process.argv.slice(2);
const RUNTIMES = ["quant", "rust", "quant-aa", "rust-aa"];

const fmt = (ns) =>
  ns >= 1e6
    ? `${(ns / 1e6).toFixed(2)} ms`
    : ns >= 1e3
      ? `${(ns / 1e3).toFixed(2)} µs`
      : `${ns.toFixed(1)} ns`;
const ratio = (r) =>
  `${r.median.toFixed(3)} [${r.ci95 ? r.ci95.map((x) => x.toFixed(3)).join(", ") : "n/a"}]`;
const geomean = (xs) =>
  Math.exp(xs.reduce((s, x) => s + Math.log(x), 0) / xs.length);

function measure() {
  const rust = path.resolve(option(args, "--rust", ""));
  const rounds = integer(option(args, "--rounds", 16), "--rounds");
  const seed = integer(
    option(args, "--seed", 625341585),
    "--seed",
    0,
    0xffffffff,
  );
  const only = new RegExp(option(args, "--only", "."));
  const outFile = path.resolve(
    option(args, "--out", path.join(root, ".cache/alien-rs/results.json")),
  );
  const directory = path.join(root, ".cache/bench");
  const manifest = JSON.parse(
    readFileSync(path.join(directory, "manifest.json"), "utf8"),
  );
  verifyBundles(directory, manifest, ["quant"]);
  for (const [file, expected] of Object.entries(
    manifest.harness?.files ?? {},
  )) {
    if (sha256(readFileSync(path.join(root, "bench", file))) !== expected) {
      throw new Error(
        `${file}: harness changed since bundle build; run node bench/build.mjs`,
      );
    }
  }
  const rustHash = sha256(readFileSync(rust));
  const selected = suites["alien-rs"].filter((s) => only.test(s.id));
  if (selected.length === 0) throw new Error("no scenarios selected");

  const worker = path.join(root, "bench/worker.mjs");
  const bundle = path.join(directory, "quant");
  const run = (runtime, id, extra = []) => {
    const [cmd, argv] = runtime.startsWith("quant")
      ? [
          process.execPath,
          ["--expose-gc", worker, bundle, id, "--suite", "alien-rs", ...extra],
        ]
      : [rust, [id, ...extra]];
    const out = execFileSync(cmd, argv, {
      cwd: root,
      encoding: "utf8",
      timeout: 900_000,
      maxBuffer: 1 << 26,
    });
    return JSON.parse(out.trim().split("\n").pop());
  };

  const verification = {};
  for (const s of selected) {
    const checked = {
      quant: run("quant", s.id, ["--verify"]),
      rust: run("rust", s.id, ["--verify"]),
    };
    assertEquivalent(s.id, checked);
    verification[s.id] = checked;
    process.stderr.write(
      `verified ${s.id}: ${checked.quant.verification.digest.slice(0, 16)}\n`,
    );
  }
  if (args.includes("--verify-only")) {
    console.log(
      `${selected.length} scenarios verified: Quant and alien-signals-rs traces agree`,
    );
    return;
  }

  const random = randomOf(seed);
  const bases = Object.fromEntries(
    selected.map((s) => [s.id, shuffle(RUNTIMES, random)]),
  );
  const results = {};
  const schedule = [];
  for (let round = 0; round < rounds; round++) {
    const blocks = [];
    for (const s of shuffle(selected, random)) {
      const order = roundOrder(bases[s.id], round);
      blocks.push({ id: s.id, order });
      for (const name of order) {
        const m = run(name, s.id);
        if (!Number.isFinite(m.nsPerStep) || m.nsPerStep <= 0)
          throw new Error(`${name}/${s.id}: invalid timing`);
        const base = name.replace(/-aa$/, "");
        if (m.checksum !== verification[s.id][base].checksum) {
          throw new Error(
            `${name}/${s.id}: timed process disagrees with preflight`,
          );
        }
        ((results[s.id] ??= {})[name] ??= []).push(m.nsPerStep);
      }
    }
    schedule.push(blocks);
    process.stderr.write(`round ${round + 1}/${rounds}\n`);
  }

  const rows = selected.map((s) => {
    const row = { id: s.id, group: s.group, note: s.note };
    for (const name of RUNTIMES) row[name] = summarize(results[s.id][name]);
    row.comparisons = {
      quantVsRust: pairedRatio(row.quant.rounds, row.rust.rounds),
      quantAA: pairedRatio(row.quant.rounds, row["quant-aa"].rounds),
      rustAA: pairedRatio(row.rust.rounds, row["rust-aa"].rounds),
    };
    return row;
  });

  const env = {
    node: process.version,
    v8: process.versions.v8,
    cpu: cpus()[0]?.model.trim(),
    cores: cpus().length,
    os: `${platform()} ${release()} ${arch()}`,
    rustc: process.env.RUSTC_VERSION ?? null,
    alienRsRev: process.env.ALIEN_RS_REV ?? null,
    rustWorkerSha256: rustHash,
    protocol: PROTOCOL,
    timing: TIMING,
    rounds,
    seed,
    manifest: { quant: manifest.quant, harness: manifest.harness },
    ci: process.env.GITHUB_ACTIONS === "true",
    run: process.env.GITHUB_RUN_ID ?? null,
    replicate: process.env.REPLICATE ?? null,
    comparison:
      "median of within-round time ratios; percentile bootstrap 95% interval over 4000 whole-round resamples",
  };
  mkdirSync(path.dirname(outFile), { recursive: true });
  writeFileSync(
    outFile,
    JSON.stringify({ env, verification, schedule, rows }, null, 2) + "\n",
  );
  const md = replicateTable({ env, rows });
  writeFileSync(outFile.replace(/\.json$/, ".md"), md + "\n");
  console.log(md);
}

function replicateTable({ env, rows }) {
  const q = rows.map((r) => r.comparisons.quantVsRust.median);
  return [
    `### Replicate ${env.replicate ?? "local"}: ${env.cpu} x${env.cores}`,
    "",
    `Node ${env.node} (V8 ${env.v8}); ${env.rustc ?? "rustc unknown"}; alien-signals-rs ${env.alienRsRev ?? "?"}; Quant ${env.manifest.quant.version} ${env.manifest.quant.commit ?? ""}; ${env.rounds} rounds, seed ${env.seed}; ${env.protocol}.`,
    "",
    "| scenario | alien-signals-rs | Quant | Quant / Rust [95%] | A/A Quant | A/A Rust |",
    "| --- | ---: | ---: | ---: | ---: | ---: |",
    ...rows.map(
      (r) =>
        `| ${r.id} | ${fmt(r.rust.median)} | ${fmt(r.quant.median)} | ${ratio(r.comparisons.quantVsRust)} | ${ratio(r.comparisons.quantAA)} | ${ratio(r.comparisons.rustAA)} |`,
    ),
    `| **geomean** | | | **${geomean(q).toFixed(3)}** | ${geomean(rows.map((r) => r.comparisons.quantAA.median)).toFixed(3)} | ${geomean(rows.map((r) => r.comparisons.rustAA.median)).toFixed(3)} |`,
  ].join("\n");
}

// Harness check: the upstream `cargo +nightly bench` (libtest, its own
// statistic) ran on the same runner after timing. Our Rust worker's
// propagate times next to it show whether this harness penalizes Rust.
function harnessCheck(dir, reps) {
  const out = [];
  for (const rep of reps) {
    const file = path.join(dir, `cargo-bench-${rep.env.replicate}.txt`);
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const libtest = Object.fromEntries(
      [
        ...text.matchAll(
          /^test propagate_(\d+)x(\d+)\s+\.\.\. bench:\s+([\d,.]+) ns\/iter/gm,
        ),
      ].map((m) => [
        `propagate.${m[1]}x${m[2]}`,
        Number(m[3].replace(/,/g, "")),
      ]),
    );
    const rows = rep.rows.filter((r) => libtest[r.id] !== undefined);
    if (rows.length === 0) continue;
    out.push(
      `#### Harness check, replicate ${rep.env.replicate}: our Rust worker vs upstream libtest on the same runner`,
      "",
      "| case | this harness (Rust) | upstream cargo bench | harness / libtest |",
      "| --- | ---: | ---: | ---: |",
      ...rows.map(
        (r) =>
          `| ${r.id} | ${fmt(r.rust.median)} | ${fmt(libtest[r.id])} | ${(r.rust.median / libtest[r.id]).toFixed(3)} |`,
      ),
      `| **geomean** | | | **${geomean(rows.map((r) => r.rust.median / libtest[r.id])).toFixed(3)}** |`,
      "",
    );
  }
  return out;
}

function report(dir) {
  const files = readdirSync(dir, { recursive: true })
    .map(String)
    .filter((f) => /replicate-\d+\.json$/.test(f))
    .sort();
  if (files.length === 0) throw new Error(`no replicate-*.json in ${dir}`);
  const reps = files.map((f) =>
    JSON.parse(readFileSync(path.join(dir, f), "utf8")),
  );
  const ids = reps[0].rows.map((r) => r.id);
  for (const rep of reps) {
    if (rep.rows.map((r) => r.id).join() !== ids.join())
      throw new Error("replicates cover different scenarios");
  }
  const digests = new Set(
    reps.map((rep) =>
      ids.map((id) => rep.verification[id].quant.verification.digest).join(),
    ),
  );
  if (digests.size !== 1)
    throw new Error("replicates verified different traces");
  const median = (xs) => {
    const s = [...xs].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const per = (id) => reps.map((rep) => rep.rows.find((r) => r.id === id));
  const lines = [
    "## Quant vs alien-signals-rs",
    "",
    "Quant: production bundle in the main harness (bench/worker.mjs) on Node. alien-signals-rs: native release build (fat LTO, codegen-units 1) of the pinned revision, same protocol.",
    `Every scenario passed a cross-runtime SHA-256 trace of results and computed/effect callback counts (${ids.length} scenarios, identical in all replicates) before timing.`,
    "Each replicate is one runner: all four runtimes of a scenario ran there in fresh processes with rotated positions. Ratio < 1 means Quant takes less time. Brackets: bootstrap 95% interval over whole rounds on that runner. A/A columns compare a runtime with itself and show the runner's noise floor.",
    "",
    "| replicate | CPU | rounds | geomean Quant / Rust | geomean A/A Quant | geomean A/A Rust |",
    "| --- | --- | ---: | ---: | ---: | ---: |",
    ...reps.map((rep, k) => {
      const g = (key) =>
        geomean(rep.rows.map((r) => r.comparisons[key].median)).toFixed(3);
      return `| ${rep.env.replicate ?? k + 1} | ${rep.env.cpu} x${rep.env.cores} | ${rep.env.rounds} | **${g("quantVsRust")}** | ${g("quantAA")} | ${g("rustAA")} |`;
    }),
    "",
    `| scenario | ${reps.map((rep, k) => `R${rep.env.replicate ?? k + 1} Quant / Rust [95%]`).join(" | ")} | median over replicates | worst A/A deviation |`,
    `| --- | ${reps.map(() => "---:").join(" | ")} | ---: | ---: |`,
    ...ids.map((id) => {
      const rows = per(id);
      const aa = Math.max(
        ...rows.flatMap((r) =>
          [r.comparisons.quantAA.median, r.comparisons.rustAA.median].map((x) =>
            Math.abs(x - 1),
          ),
        ),
      );
      return `| ${id} | ${rows.map((r) => ratio(r.comparisons.quantVsRust)).join(" | ")} | **${median(rows.map((r) => r.comparisons.quantVsRust.median)).toFixed(3)}** | ${(aa * 100).toFixed(1)}% |`;
    }),
    "",
    ...harnessCheck(dir, reps),
    ...reps.map((rep) => replicateTable(rep) + "\n"),
  ];
  const md = lines.join("\n");
  writeFileSync(path.join(dir, "report.md"), md + "\n");
  console.log(md);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n");
}

const dir = option(args, "--report", null);
if (dir) report(path.resolve(dir));
else measure();
