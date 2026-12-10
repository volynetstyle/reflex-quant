// Memory side of the repair suite: per scenario and Quant bundle, the heap
// left after warm-up and a full collection (what the graph and any transient
// structure retain), and the collections that ran while sampling (allocation
// pressure). Fresh worker process per sample; the median of --rounds.
//
//   node bench/build.mjs --main <dir> && node bench/repair-heap.mjs [--rounds 3] [--out file.json]
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { integer, option } from "./protocol.mjs";
import { suites } from "./suites.mjs";

const root = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const rounds = integer(option(args, "--rounds", 3), "--rounds");
const outFile = path.resolve(option(args, "--out", path.join(root, ".cache/bench/repair-heap.json")));
const directory = path.join(root, ".cache/bench");
const manifest = JSON.parse(readFileSync(path.join(directory, "manifest.json"), "utf8"));
const runtimes = manifest["quant-main"] === undefined ? ["quant"] : ["quant", "quant-main"];
const median = (xs) => [...xs].sort((a, b) => a - b)[xs.length >> 1];

const rows = [];
for (const s of suites.repair) {
  const row = { id: s.id };
  for (const name of runtimes) {
    const samples = [];
    for (let r = 0; r < rounds; r++) {
      const out = execFileSync(
        process.execPath,
        ["--expose-gc", path.join(root, "bench/worker.mjs"), path.join(directory, name), s.id, "--suite", "repair", "--gc"],
        { cwd: root, encoding: "utf8", timeout: 180_000, maxBuffer: 1 << 26 },
      );
      const m = JSON.parse(out.trim().split("\n").pop());
      samples.push({ heap: m.heap.heapUsed, gcPerMStep: (m.gc.events / m.steps) * 1e6, gcUsPerMStep: (m.gc.costUs / m.steps) * 1e6 });
    }
    row[name] = {
      heapKiB: median(samples.map((x) => x.heap)) / 1024,
      gcPerMStep: median(samples.map((x) => x.gcPerMStep)),
      gcUsPerMStep: median(samples.map((x) => x.gcUsPerMStep)),
      samples,
    };
  }
  rows.push(row);
  process.stderr.write(`${s.id}\n`);
}

mkdirSync(path.dirname(outFile), { recursive: true });
writeFileSync(outFile, JSON.stringify({ node: process.version, rounds, manifest, rows }, null, 2) + "\n");
const f = (x) => x.toFixed(1);
const lines = [
  `Node ${process.version}; median of ${rounds} fresh processes. Heap after warm-up and a full GC; collections while sampling, per million steps.`,
  "",
  `| scenario | ${runtimes.map((n) => `${n} heap KiB | ${n} GCs/Mstep | ${n} GC µs/Mstep`).join(" | ")} |`,
  `| --- | ${runtimes.map(() => "---: | ---: | ---:").join(" | ")} |`,
  ...rows.map((r) => `| ${r.id} | ${runtimes.map((n) => `${f(r[n].heapKiB)} | ${f(r[n].gcPerMStep)} | ${f(r[n].gcUsPerMStep)}`).join(" | ")} |`),
];
writeFileSync(outFile.replace(/\.json$/, ".md"), lines.join("\n") + "\n");
console.log(lines.join("\n"));
