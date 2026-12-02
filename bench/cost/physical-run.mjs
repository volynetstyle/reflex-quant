// Runner for the validation-walk probes (bench/cost/physical.mjs,
// research/PHYSICAL-VALIDATE.md). One fresh process per cell and round, a
// shuffled order per round, A/A cells, raw ns/step and GC reports kept.
//
//   node bench/build.mjs && node bench/cost/build.mjs
//   node bench/cost/physical-run.mjs [rounds=7]     # 0: checksums only
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import path from "node:path";
import { permutation } from "../scaling.mjs";
import { scenarios } from "./physical.mjs";

const rounds = Number(process.argv[2] ?? 7);
assert.ok(Number.isInteger(rounds) && (rounds === 0 || rounds >= 5));
const root = path.resolve(import.meta.dirname, "../..");
const bundle = path.join(root, ".cache/cost/quant-internals");
const only = new RegExp(process.env.ONLY ?? ".");
const cells = scenarios.filter(({ id }) => only.test(id)).map(({ id }) => ({ label: id.split(".")[1], id }));
for (const id of ["validate.kernel.random@4096", "validate.chain.random@4096", "validate.chain.random@16384"])
  cells.push({ label: "A/A", id });

function worker(args) {
  const out = execFileSync(process.execPath, ["--expose-gc", path.join(root, "bench/worker.mjs"), bundle, ...args, "--suite", "physical"], {
    encoding: "utf8", timeout: 180_000,
  });
  return JSON.parse(out.trim());
}
// The four walks over one fixture give one answer; the kernel cell its own.
const group = (id) => (id.includes(".kernel.") ? id : id.replace(/\.(chain|early|unroll2|vector|split|floor)\./, ".walk."));
const checks = new Map();
for (const { id } of cells) {
  const { checksum } = worker([id, "--verify"]);
  const g = group(id);
  if (checks.has(g)) assert.equal(checksum, checks.get(g), id);
  checks.set(g, checksum);
}
const samples = [];
const seed = (Number(process.env.GITHUB_RUN_ID ?? 5051) + 31 * Number(process.env.REPETITION ?? 0)) >>> 0;
for (let round = 0; round < rounds; round++) {
  for (const k of permutation(cells.length, seed + round * 7919)) {
    const { label, id } = cells[k];
    const m = worker([id, "--gc"]);
    assert.equal(m.checksum, checks.get(group(id)), id);
    samples.push({ round, label, ...m });
  }
  console.log(`physical: round ${round + 1}/${rounds}`);
}
const out = path.join(root, ".cache/physical-results");
mkdirSync(out, { recursive: true });
writeFileSync(path.join(out, "physical.json"), JSON.stringify({
  cpu: cpus()[0].model, node: process.version, v8: process.versions.v8, sha: process.env.GITHUB_SHA ?? null, seed,
  bundle: createHash("sha256").update(readFileSync(path.join(bundle, "index.mjs"))).digest("hex"),
  checks: Object.fromEntries(checks), cells, samples,
}, null, 2) + "\n");
console.log(`${cells.length} cells verified, ${samples.length} timed`);
