// Quant (JS, Node) vs alien-signals-rs (native Rust) on the propagate
// workload of alien-signals-rs benches/propagate.rs. Each case/runtime/round
// is a fresh process; both runtimes of a case run back to back with the
// first position alternating per round, and case order reverses on odd
// rounds. Reported time is the median of per-process medians.
//
//   node bench/alien-rs/run.mjs --rust <binary> [--rounds 9] [--out file.json]
//
// Requires `npm run build` (Quant from dist/) and the release binary from
// bench/alien-rs/rust.

import { spawnSync } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// The uncommented cases of benches/propagate.rs.
const CASES = [
  "1x1",
  "1x10",
  "1x100",
  "1x1000",
  "10x1",
  "10x10",
  "10x100",
  "10x1000",
  "100x1",
  "100x10",
  "100x100",
  "100x1000",
  "1000x1",
  "1000x10",
  "1000x100",
];

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};
const rust = opt("rust");
if (!rust) throw new Error("--rust <path to alien-rs-propagate> is required");
const rounds = Number(opt("rounds", "9"));
const quant = fileURLToPath(new URL("./quant.mjs", import.meta.url));

const RUNTIMES = {
  rust: (c) => [rust, [c]],
  quant: (c) => [process.execPath, ["--expose-gc", quant, c]],
};

function once(runtime, c) {
  const [cmd, argv] = RUNTIMES[runtime](c);
  const p = spawnSync(cmd, argv, { encoding: "utf8" });
  if (p.status !== 0) throw new Error(`${runtime} ${c}: ${p.stderr}`);
  return JSON.parse(p.stdout).ns;
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const raw = Object.fromEntries(CASES.map((c) => [c, { rust: [], quant: [] }]));
for (let r = 0; r < rounds; r++) {
  const cases = r % 2 ? [...CASES].reverse() : CASES;
  const order = r % 2 ? ["quant", "rust"] : ["rust", "quant"];
  for (const c of cases) {
    for (const rt of order) raw[c][rt].push(once(rt, c));
    console.error(`round ${r + 1}/${rounds} ${c}`);
  }
}

const rows = CASES.map((c) => {
  const rs = median(raw[c].rust);
  const q = median(raw[c].quant);
  return { case: c, rust: rs, quant: q, ratio: q / rs, raw: raw[c] };
});
const geomean = Math.exp(
  rows.reduce((s, r) => s + Math.log(r.ratio), 0) / rows.length,
);

const fmt = (ns) =>
  ns >= 1e6
    ? `${(ns / 1e6).toFixed(2)} ms`
    : ns >= 1e3
      ? `${(ns / 1e3).toFixed(2)} µs`
      : `${ns.toFixed(1)} ns`;

const table = [
  `| case (W×H) | alien-signals-rs | Quant (Node) | Quant / Rust |`,
  `| --- | ---: | ---: | ---: |`,
  ...rows.map(
    (r) =>
      `| ${r.case} | ${fmt(r.rust)} | ${fmt(r.quant)} | ${r.ratio.toFixed(3)} |`,
  ),
  `| **geomean** | | | **${geomean.toFixed(3)}** |`,
].join("\n");

console.log(table);
const out = opt("out");
if (out) {
  writeFileSync(
    out,
    JSON.stringify({ rounds, node: process.version, geomean, rows }, null, 2) +
      "\n",
  );
}
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    `## Quant vs alien-signals-rs: propagate\n\n` +
      `ns/iter, median of ${rounds} fresh-process medians; ratio < 1 means Quant is faster.\n\n` +
      table +
      "\n",
  );
}
