// Cross-engine runner: the same cells (bench/engines/cells.mjs) in Node (V8),
// SpiderMonkey and JavaScriptCore shells, one fresh process per measurement.
//
//   node bench/engines/run.mjs [--rounds 7] [--engines node,sm,jsc]
//
// Shells come from jsvu (`~/.jsvu/bin`, or JSVU_BIN). --rounds 0 only checks
// that every engine and runtime gives the same checksum for every cell.
// Results, with engine versions (jsvu's status.json) and the CPU, go to
// .cache/engines/results.json; the printed table is the median, over rounds,
// of the paired ratio quant / quant-main within one engine.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, homedir } from "node:os";
import path from "node:path";
import { permutation } from "../scaling.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const out = path.join(root, ".cache/engines");
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? fallback : process.argv[i + 1];
};
const rounds = Number(arg("--rounds", "7"));
const bin = process.env.JSVU_BIN ?? path.join(homedir(), ".jsvu/bin");
const windows = process.platform === "win32";

// On Windows jsvu installs .cmd wrappers around engines/<name>/<name>.exe;
// the executable is called directly, so arguments are never re-parsed by cmd.
function shell(names) {
  for (const name of names) {
    const exe = path.join(path.dirname(bin), "engines", name, `${name}.exe`);
    if (windows && existsSync(exe)) return exe;
    const p = path.join(bin, name);
    if (!windows && existsSync(p)) return p;
  }
  return null;
}
const known = {
  node: { cmd: process.execPath, args: (cell) => ["--expose-gc", cell] },
  // SM / JSC override the jsvu lookup, e.g. a pinned `spidermonkey-<version>`.
  sm: { cmd: process.env.SM ?? shell(["spidermonkey", "sm"]), args: (cell) => ["-m", cell] },
  jsc: { cmd: process.env.JSC ?? shell(["javascriptcore", "jsc"]), args: (cell) => ["-m", cell] },
};
const wanted = arg("--engines", "node,sm,jsc").split(",");
const engines = Object.fromEntries(wanted.filter((e) => known[e]?.cmd).map((e) => [e, known[e]]));
const missing = wanted.filter((e) => !engines[e]);
if (missing.length) console.log(`not installed (${bin}): ${missing.join(", ")}`);

const manifest = JSON.parse(readFileSync(path.join(out, "manifest.json"), "utf8"));
const status = path.join(path.dirname(bin), "status.json");
const versions = {
  node: { node: process.version, v8: process.versions.v8 },
  jsvu: existsSync(status) ? JSON.parse(readFileSync(status, "utf8")) : null,
};

function exec(engine, cell) {
  const { cmd, args } = engines[engine];
  const text = execFileSync(cmd, args(cell), { encoding: "utf8", timeout: 180_000 });
  const line = text.trim().split("\n").filter((l) => l.startsWith("{")).at(-1);
  if (line === undefined) throw new Error(`${engine} ${cell}: no result\n${text}`);
  return JSON.parse(line);
}
const cellPath = (runtime, suite, id, verify) =>
  path.join(out, "cells", runtime, suite, `${id}${verify ? ".verify" : ""}.mjs`);

// Same answers everywhere.
const checks = {};
for (const engine of Object.keys(engines)) {
  for (const runtime of manifest.runtimes) {
    for (const [suite, id] of manifest.cells) {
      const { checksum } = exec(engine, cellPath(runtime, suite, id, true));
      const key = `${suite}/${id}`;
      if (key in checks && checks[key] !== checksum)
        throw new Error(`${engine} ${runtime} ${key}: checksum ${checksum}, expected ${checks[key]}`);
      checks[key] = checksum;
    }
  }
}
const units = Object.keys(engines).flatMap((engine) =>
  manifest.runtimes.flatMap((runtime) => manifest.cells.map(([suite, id]) => ({ engine, runtime, suite, id }))));
console.log(`${Object.keys(engines).join(", ")}: ${units.length} cells verified`);

const samples = [];
const seed = (Number(process.env.GITHUB_RUN_ID ?? 4099) + 31 * Number(process.env.REPETITION ?? 0)) >>> 0;
for (let round = 0; round < rounds; round++) {
  for (const k of permutation(units.length, seed + round * 7919)) {
    const u = units[k];
    const m = exec(u.engine, cellPath(u.runtime, u.suite, u.id, false));
    if (m.checksum !== checks[`${u.suite}/${u.id}`]) throw new Error(`${u.engine} ${u.runtime} ${u.id}: checksum changed`);
    // The bench adapter names main's bundle "quant" as well: keep the cell's label.
    samples.push({ ...m, adapter: m.runtime, round, engine: u.engine, runtime: u.runtime });
  }
  console.log(`round ${round + 1}/${rounds}`);
}

const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const summary = [];
if (rounds > 0 && manifest.runtimes.includes("quant-main")) {
  for (const engine of Object.keys(engines)) {
    for (const [suite, id] of manifest.cells) {
      const at = (runtime, round) => samples.find((s) => s.engine === engine && s.runtime === runtime && s.id === id && s.round === round)?.nsPerStep;
      const ratios = [];
      for (let r = 0; r < rounds; r++) ratios.push(at("quant", r) / at("quant-main", r));
      summary.push({ engine, suite, id, ratio: median(ratios), ratios });
      console.log(`${engine.padEnd(4)} ${id.padEnd(28)} quant/main ${median(ratios).toFixed(3)}`);
    }
  }
}
writeFileSync(path.join(out, "results.json"), JSON.stringify({
  cpu: cpus()[0].model, platform: `${process.platform}-${process.arch}`, sha: process.env.GITHUB_SHA ?? null,
  rounds, seed, versions, engines: Object.fromEntries(Object.entries(engines).map(([e, v]) => [e, v.cmd])),
  bench: manifest.bench, checks, summary, samples,
}, null, 2) + "\n");
