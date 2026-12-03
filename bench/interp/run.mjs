// Interpreter-lever study: one engine tier per invocation, every cell of
// plan.json as a fresh process per measurement.
//
//   node bench/interp/build.mjs
//   node bench/interp/run.mjs --mode sm-interp [--rounds 5] [--verify-only] [--only <cell regex>]
//
// Engines: Node (V8) by default; the shells come from ENGINE_BIN or ~/.jsvu/bin.
// Before timing, every variant must give base's checksum in this engine; a
// variant that does not is left out of that cell (and reported). Each round
// runs every cell's variants in an order that rotates and reverses with the
// round, so variant and position are not confounded. On Linux each process is
// pinned to PIN_CPU (default 1) with taskset. Results are appended, one JSON
// line per process, to .cache/interp/results/<mode>.jsonl.
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cpus, homedir } from "node:os";
import path from "node:path";

const here = import.meta.dirname;
const root = path.resolve(here, "../..");
const out = path.join(root, ".cache/interp");
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? fallback : process.argv[i + 1];
};
const mode = arg("--mode", "v8-full");
const rounds = Number(arg("--rounds", "5"));
const verifyOnly = process.argv.includes("--verify-only");
const only = arg("--only", "") ? new RegExp(arg("--only", "")) : null;
const bin = process.env.JSVU_BIN ?? path.join(homedir(), ".jsvu/bin");

// engine: [default binary, supports ES modules, module flag]
const ENGINES = {
  node: [process.execPath, true, null],
  sm: [path.join(bin, "spidermonkey"), true, "-m"],
  jsc: [path.join(bin, "javascriptcore"), true, "-m"],
  qjs: [path.join(bin, "quickjs"), true, "-m"],
  hermes: [path.join(bin, "hermes"), false, null],
  xs: [path.join(bin, "xs"), false, null],
};
const MODES = {
  "v8-ignition": ["node", ["--jitless", "--expose-gc"]],
  "v8-sparkplug": ["node", ["--no-maglev", "--no-turbofan", "--always-sparkplug", "--expose-gc"]],
  "v8-maglev": ["node", ["--no-turbofan", "--expose-gc"]],
  "v8-full": ["node", ["--expose-gc"]],
  "sm-interp": ["sm", ["--no-blinterp", "--no-baseline", "--no-ion"]],
  "sm-blinterp": ["sm", ["--no-baseline", "--no-ion"]],
  "sm-baseline": ["sm", ["--no-ion"]],
  "sm-full": ["sm", []],
  "jsc-llint": ["jsc", ["--useJIT=false"]],
  "jsc-baseline": ["jsc", ["--useDFGJIT=false"]],
  "jsc-dfg": ["jsc", ["--useFTLJIT=false"]],
  "jsc-full": ["jsc", []],
  "qjs": ["qjs", []],
  "hermes": ["hermes", []],
  "xs": ["xs", []],
};
if (!MODES[mode]) throw new Error(`unknown mode ${mode}; expected one of ${Object.keys(MODES).join(", ")}`);
const [engine, flags] = MODES[mode];
const [defaultCmd, modules, moduleFlag] = ENGINES[engine];
const cmd = engine === "node" ? defaultCmd : (process.env.ENGINE_BIN ?? defaultCmd);
if (!existsSync(cmd)) throw new Error(`${engine}: ${cmd} not found (set ENGINE_BIN)`);
const pin = process.platform === "linux" && spawnSync("taskset", ["-V"]).status === 0
  ? ["taskset", "-c", process.env.PIN_CPU ?? "1"] : [];

const plan = JSON.parse(readFileSync(path.join(here, "plan.json"), "utf8"));
if (!existsSync(path.join(out, "manifest.json"))) throw new Error("run node bench/interp/build.mjs first");

function cellFile(variant, key, verify) {
  const [suite, id] = key.split("/");
  const stem = path.join(out, "cells", variant, suite, id + (verify ? ".verify" : ""));
  const module = modules && suite !== "cjs";
  return { file: module ? `${stem}.mjs` : `${stem}.js`, module };
}

function measure(variant, key, verify) {
  const { file, module } = cellFile(variant, key, verify);
  const argv = [...flags, ...(module && moduleFlag ? [moduleFlag] : []), file];
  const [exe, ...rest] = pin.length ? [...pin, cmd, ...argv] : [cmd, ...argv];
  const r = spawnSync(exe, rest, { encoding: "utf8", maxBuffer: 1 << 26, timeout: 900_000 });
  const line = (r.stdout ?? "").trim().split(/\r?\n/).filter((l) => l.startsWith("{")).pop();
  if (!line) return { error: `${r.status ?? r.signal ?? r.error}: ${(r.stderr || r.stdout || "").slice(0, 400)}` };
  return JSON.parse(line);
}

mkdirSync(path.join(out, "results"), { recursive: true });
const resultsFile = path.join(out, "results", `${mode}.jsonl`);
const jsvuStatus = path.join(path.dirname(bin), "status.json");
const env = {
  mode, engine, cmd: path.basename(cmd), flags, pin: pin.join(" ") || null, rounds,
  node: process.version, v8: process.versions.v8,
  jsvu: existsSync(jsvuStatus) ? JSON.parse(readFileSync(jsvuStatus, "utf8")) : null,
  cpu: cpus()[0]?.model ?? null, cpus: cpus().length, platform: `${process.platform}-${process.arch}`,
  sha: process.env.GITHUB_SHA ?? JSON.parse(readFileSync(path.join(out, "manifest.json"), "utf8")).commit,
};
writeFileSync(path.join(out, "results", `${mode}.env.json`), JSON.stringify(env, null, 2) + "\n");

// Same answers before any timing.
const timed = {};
const verification = [];
for (const [key, list] of Object.entries(plan.cells)) {
  if (only && !only.test(key)) continue;
  const sums = {};
  for (const variant of ["base", "aa", ...list]) {
    const r = measure(variant, key, true);
    sums[variant] = r.error ? `error ${r.error}` : r.checksum;
  }
  const ok = typeof sums.base === "number";
  const keep = ok ? Object.keys(sums).filter((v) => sums[v] === sums.base) : [];
  const dropped = Object.keys(sums).filter((v) => !keep.includes(v));
  verification.push({ key, sums, dropped });
  console.log(`${mode} ${key}: ${dropped.length ? `DROPPED ${dropped.join(",")} ${JSON.stringify(sums)}` : "ok"}`);
  if (keep.length > 1) timed[key] = keep;
}
writeFileSync(path.join(out, "results", `${mode}.verify.json`), JSON.stringify(verification, null, 2) + "\n");
if (verifyOnly || rounds === 0) process.exit(0);

rmSync(resultsFile, { force: true });
let n = 0;
let errors = 0;
for (let round = 0; round < rounds; round++) {
  for (const [key, list] of Object.entries(timed)) {
    const shift = round % list.length;
    const order = [...list.slice(shift), ...list.slice(0, shift)];
    if (round % 2 === 1) order.reverse();
    for (const variant of order) {
      const r = measure(variant, key, false);
      appendFileSync(resultsFile, JSON.stringify({ mode, engine, round, variant, key, ...r }) + "\n");
      n++;
      if (r.error) {
        errors++;
        console.log(`ERR ${mode} ${variant} ${key}: ${r.error}`);
      }
    }
  }
  console.log(`${mode}: round ${round + 1}/${rounds} (${n} processes, ${errors} errors)`);
}
